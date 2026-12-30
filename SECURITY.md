# Seguridad y privacidad — Vitalia

Vitalia guarda **información médica sensible**. Este documento describe el modelo de amenazas, los controles implementados (con referencias al código), el riesgo residual y la configuración mínima para producción.

> Estado: MVP de demostración (fases 1 a 5). No apto para datos reales hasta completar el checklist de producción (§7). Arquitectura en [ARCHITECTURE.md](ARCHITECTURE.md); modelo de datos y triggers en [DATABASE.md](DATABASE.md).

---

## 1. Activos a proteger

| Activo | Dónde vive | Sensibilidad |
| --- | --- | --- |
| Información clínica (Mi salud, registros, informes) | PostgreSQL | Muy alta |
| Archivos médicos (PDF/JPG/PNG) | Storage privado (disco local / S3) | Muy alta |
| Identidad del paciente (nombre, DNI, teléfono, contactos) | PostgreSQL | Alta |
| Credenciales (hash de contraseña, secreto TOTP, sesiones, tokens) | PostgreSQL (hash/cifrado) | Crítica |
| Autorizaciones médico ↔ paciente | PostgreSQL | Alta (definen quién ve qué) |
| Registro de auditoría | PostgreSQL (append-only) | Alta (evidencia) |
| `APP_SECRET` | Variable de entorno | Crítica |

## 2. Actores y límites de confianza

- **Paciente**: dueño de sus datos. Sólo accede a lo propio.
- **Médico**: sólo accede a un paciente con un **acceso vigente** otorgado por ese paciente, y sólo a los recursos y acciones permitidos.
- **Administrador**: gestiona cuentas y verifica matrículas. **No** tiene acceso a información médica.
- **Anónimo / atacante externo**: sólo ve páginas públicas.
- **Operador con acceso a la base o al servidor**: fuera del modelo de la aplicación; se mitiga con cifrado, hashing, auditoría encadenada y controles de infraestructura (§7).

El navegador **nunca** es de confianza: toda autorización se resuelve en el servidor.

## 3. Resumen de controles

| Área | Control | Código |
| --- | --- | --- |
| Contraseñas | Argon2id (19 MiB, t=2, p=1); re-hash automático si se endurecen los parámetros; bloqueo de contraseñas comunes y de las que contienen el email | `src/server/auth/password.ts`, `src/features/auth/schemas.ts` |
| Fuerza bruta | Bloqueo por cuenta en la base (5 fallos → 15 min, progresivo hasta 24 h) + límite por IP + mismo umbral para emails inexistentes | `src/server/auth/service.ts` (`authenticate`) |
| Enumeración | Mensaje y tiempo de respuesta equivalentes en login; registro y recuperación responden igual exista o no la cuenta (el email de recuperación se envía después de responder) | `service.ts`, `features/auth/actions.ts` |
| Verificación de email | Obligatoria antes del primer login; token de un solo uso (24 h), guardado como hash, que se consume con POST (los escáneres de enlaces del correo no lo consumen) | `service.ts`, `app/(auth)/verify-email` |
| MFA | TOTP (RFC 6238) con anti-replay, 10 códigos de recuperación de un solo uso (hash), secreto cifrado con AES-256-GCM, desafío firmado de 5 min entre contraseña y código. Obligatoria para administradores en producción (`MFA_REQUIRED_ROLES`) | `src/server/auth/mfa.ts`, `totp.ts` |
| Sesiones | Token de 256 bits; en la base sólo su SHA-256; cookie `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`; vencimiento absoluto **y** por inactividad según rol (paciente 7 d / 24 h; médico y administrador 12 h / 2 h); se pueden listar y cerrar; cambiar o restablecer la contraseña cierra las demás sesiones | `src/server/auth/session.ts`, `cookies.ts` |
| Autorización | DAL único (`requireRole` / `authorizeRole`) en layouts, páginas, server actions y route handlers; el `patientId` siempre sale de la sesión | `src/server/auth/dal.ts`, `src/server/patient/context.ts` |
| Acceso médico | Política única evaluada en cada request contra la base (grant activo, no revocado, no vencido, médico verificado); las consultas piden sólo lo autorizado | `src/server/access/policy.ts`, `doctor-view.ts` |
| Archivos | Sin URLs públicas; enlaces **temporales firmados** (HMAC, 10 min, atados a usuario + archivo + modo) además de la sesión; tipo validado por firma de bytes; 15 MB máx.; nombre aleatorio en el storage; se quitan metadatos EXIF/GPS de las imágenes; respuesta con `nosniff`, CSP `default-src 'none'`, `no-store` | `src/server/files/*`, `app/api/files/[fileId]/route.ts` |
| XSS | React escapa por defecto; CSP con **nonce por request** y `strict-dynamic`; sin `dangerouslySetInnerHTML` | `src/proxy.ts` |
| CSRF | Server actions con verificación de `Origin` (Next.js); cookies `SameSite`; exportación sólo por POST desde el mismo origen | `app/api/export/route.ts` |
| Cabeceras | `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, HSTS en producción, sin `X-Powered-By` | `next.config.ts`, `src/proxy.ts` |
| Auditoría | Registro append-only con cadena de hashes, triggers que impiden `UPDATE`/`DELETE`/`TRUNCATE`, lista blanca de metadatos, IP anonimizada | `src/server/audit/*`, migración `security_audit` |
| Informes clínicos | Versiones append-only (trigger), con autor, fecha y motivo de cada corrección; el paciente no puede borrar informes de médicos | `src/server/medical/reports.ts` |
| Errores | Páginas de error sin detalles internos (sólo un código para soporte); respuestas de API genéricas; los formularios convierten fallas inesperadas en un mensaje amable sin datos internos | `app/error.tsx`, `src/server/action-errors.ts` |
| Operaciones destructivas | Eliminar, revocar o rechazar piden confirmación explícita en un diálogo accesible | `src/components/ui/confirm-dialog.tsx` |
| Secretos | Sólo en `.env` (ignorado por git); `APP_SECRET` obligatorio en producción y se rechaza el valor de ejemplo; subclaves por propósito (HKDF) | `src/server/env.ts`, `src/server/crypto/keys.ts` |

## 4. Modelo de amenazas

Para cada riesgo: **escenario → mitigaciones existentes → riesgo residual / pendiente**.

### 4.1 Robo de cuenta (credenciales)
- **Escenario**: phishing, reutilización de contraseñas filtradas, credential stuffing.
- **Mitigaciones**: Argon2id; contraseñas comunes bloqueadas; bloqueo progresivo por cuenta; límite por IP; MFA TOTP opcional (obligatoria para administradores en producción) con anti-replay y códigos de recuperación; email al bloquearse la cuenta, al cambiar la contraseña y al activar o desactivar MFA; "Actividad de mi cuenta" muestra inicios de sesión con dispositivo e IP aproximada; cierre remoto de sesiones.
- **Residual / pendiente**: verificar contraseñas contra Have I Been Pwned; ofrecer passkeys (WebAuthn); alertas por inicio de sesión desde un dispositivo nuevo.

### 4.2 Médico malicioso
- **Escenario**: un profesional autorizado intenta ver más de lo permitido, conservar el acceso o alterar información.
- **Mitigaciones**: sólo accede con código de un solo uso **del paciente** y aceptación explícita; permisos por recurso y acción; vencimiento real; revocación inmediata; cada vista, apertura y descarga queda en la auditoría **y el paciente la ve**; los intentos sin permiso se registran (`ACCESS_DENIED`) y también se muestran al paciente; los informes no se pueden reemplazar en silencio (versiones inmutables con autor y motivo); no ve datos de contacto; su propio registro de actividad no repite títulos clínicos; perder la verificación de matrícula corta todos sus accesos.
- **Residual**: lo que ya vio puede copiarlo (capturas de pantalla, descargas). Es inherente; la auditoría deja evidencia. Pendiente: marcas de agua en descargas y alertas por descargas masivas.

### 4.3 Usuario modificando IDs (IDOR)
- **Escenario**: cambiar `recordId`, `fileId`, `patientId`, `grantId` o `publicId` en URLs, formularios o requests.
- **Mitigaciones**: el `patientId` del paciente sale siempre de la sesión; todas las consultas filtran por dueño (`where: { id, patientId }`); las del médico, por grant y categoría permitida; un id ajeno responde **404, igual que uno inexistente**; ids `cuid` no secuenciales; cerrar sesiones filtra por `userId`.
- **Tests**: `patient-isolation.test.ts`, `doctor-access.test.ts` (caso 6), `audit-security.test.ts`.

### 4.4 Acceso a archivos ajenos
- **Escenario**: obtener o adivinar la URL de un archivo y descargarlo sin permiso.
- **Mitigaciones**: los bytes viven fuera de la carpeta pública con una clave aleatoria; `/api/files/[id]` exige **sesión + permiso + enlace firmado vigente atado al usuario**; un enlace copiado no sirve a otra persona ni después de 10 minutos; `Cache-Control: no-store`; cada apertura y descarga se audita; el administrador no tiene acceso.
- **Residual**: con S3, configurar el bucket como privado (Block Public Access) y sin URLs prefirmadas de larga duración.

### 4.5 Escalamiento de privilegios
- **Escenario**: un paciente intenta usar funciones de médico o de administración; un médico pendiente intenta operar.
- **Mitigaciones**: roles en tabla propia, sin ningún endpoint para modificarlos; el registro asigna un rol fijo; cada página y acción verifica rol **en el servidor**; las capacidades clínicas exigen además matrícula `VERIFIED`; el área de administración exige MFA en producción; la autoverificación de matrícula está bloqueada.
- **Residual**: los cambios de rol se hacen por base de datos (proceso operativo); pendiente: herramienta de administración con doble aprobación y auditoría.

### 4.6 Robo de sesión
- **Escenario**: XSS que lee la cookie, red insegura, equipo compartido, token filtrado en logs.
- **Mitigaciones**: cookie `HttpOnly` + `Secure` + `__Host-` + `SameSite=Lax`; CSP con nonce (dificulta el XSS); HSTS; el token sólo se guarda como hash; vencimiento por inactividad y absoluto, más corto para roles privilegiados; listado y cierre de sesiones; "cerrar todas las demás"; el cambio de contraseña invalida las otras sesiones.
- **Residual**: no se ata la sesión a la IP (los móviles cambian de IP con frecuencia). Pendiente: step-up de MFA para acciones críticas.

### 4.7 Ataques de fuerza bruta
- **Escenario**: adivinar contraseñas, códigos MFA, códigos de vinculación o tokens.
- **Mitigaciones**: bloqueo por cuenta persistido en la base (funciona con varias instancias); límites por IP en login, registro y recuperación; 5 intentos de MFA por usuario cada 15 min; los códigos de vinculación tienen ~40 bits, vencen en 60 min, son de un solo uso, admiten 10 intentos por médico y sólo los pueden usar médicos verificados; los tokens tienen 256 bits.
- **Residual**: los límites por IP viven en memoria y se pueden saltear falseando `X-Forwarded-For` si no hay un proxy que lo sobrescriba (§7). El bloqueo por cuenta no depende de la IP.

### 4.8 Subida de archivos maliciosos
- **Escenario**: HTML o JS disfrazado de PDF, archivos políglotas, archivos gigantes, nombres con path traversal, malware.
- **Mitigaciones**: tipo detectado por **firma de bytes**, con extensión consistente (sólo PDF/JPG/PNG); 15 MB máximo validado en cliente, en server action y en límites del framework; nombre original saneado y nunca usado como ruta; clave de storage aleatoria con protección contra path traversal; el servidor nunca ejecuta ni interpreta los archivos; se sirven con `nosniff`, `Content-Disposition` y CSP `default-src 'none'`; se eliminan metadatos EXIF/GPS. El hook antivirus está preparado en `src/server/files/scan.ts`.
- **Análisis automático (Fase 6)**: los archivos se leen con librerías locales (pdf.js vía `unpdf` y Tesseract en WebAssembly) que **no ejecutan** el contenido: sólo extraen texto o renderizan páginas. El análisis corre después de validar el archivo, con un máximo de páginas para OCR (`OCR_MAX_PAGES`), sin red (ningún documento se envía a terceros) y sus errores sólo marcan el estudio como `FAILED`: el original sigue disponible.
- **Residual / pendiente**: conectar un antivirus real (por ejemplo ClamAV); los PDF pueden contener JavaScript que interpreta el visor del navegador (aislado por el navegador; se puede forzar la descarga). Un PDF diseñado para consumir mucha CPU al renderizarse podría demorar el análisis en segundo plano: en producción conviene moverlo a un proceso o cola aparte con límite de tiempo.

### 4.11 Datos extraídos incorrectos o manipulados (Fase 6)
- **Escenario**: el OCR lee mal un valor; alguien altera el archivo del storage; un resultado no confirmado se toma como definitivo; un médico ve valores que el paciente no revisó.
- **Mitigaciones**: **el original nunca se modifica** (storage write-once, trigger `medical_files_immutable`) y siempre está visible junto a lo extraído; antes de analizar se verifica el SHA-256 del archivo almacenado (`INTEGRITY_MISMATCH`); todo lo extraído nace `PENDING` y sólo lo `CONFIRMED` llega a Evolución y a los médicos; cada valor muestra su procedencia (documento, institución, fecha, método, confianza, quién lo confirmó y qué se corrigió); el nombre original y los valores detectados se conservan; no hay interpretación clínica (sólo "Fuera del rango informado por el laboratorio").
- **Permisos**: las mediciones heredan la categoría de su registro y las consultas del médico filtran en la base por las categorías con `VIEW` del acceso vigente; un trigger impide asociar una medición o extracción a un registro de otro paciente.

### 4.9 Fuga de información
- **Escenario**: datos en logs, mensajes de error, respuestas de API, exportaciones o cachés.
- **Mitigaciones**: la auditoría guarda sólo ids y metadatos de una lista blanca (nunca títulos, contenidos, nombres de archivo, emails, contraseñas, tokens ni códigos); IP anonimizada; los logs del servidor no imprimen contenido; las páginas de error no muestran detalles; HTML dinámico con `no-store`; la exportación excluye hashes, secretos y datos de terceros; el médico nunca recibe secciones no autorizadas (no se consultan); el administrador ve sólo datos de cuenta.
- **Residual**: con `MAIL_TRANSPORT=console`, los enlaces de los emails quedan en los logs. Sólo debe usarse en desarrollo (la app lo advierte en producción).

### 4.10 Administrador interno abusivo
- **Escenario**: un administrador intenta leer historias clínicas o manipular la evidencia.
- **Mitigaciones**: el rol `ADMIN` no tiene acceso a información médica (consultas con `select` explícito, sin rutas de datos clínicos, sin acceso a archivos, verificado en tests); sus acciones se auditan (`DOCTOR_VERIFICATION_DECIDED`); MFA obligatoria en producción; no puede verificar su propia matrícula; la auditoría es inmutable desde la aplicación y la manipulación directa en la base se detecta con la cadena de hashes (`npm run audit:verify`).
- **Residual**: un administrador **de infraestructura** (DBA, root del servidor) queda fuera del modelo de la aplicación. Mitigar con separación de funciones, rol de base sin permisos de `UPDATE`/`DELETE` sobre `audit_events`, exportación periódica de los hashes a un almacenamiento WORM y monitoreo (§7).

### 4.12 Asistente e IA sobre el historial (Fase 7)
- **Escenario**: un médico usa el asistente para obtener información no autorizada ("¿qué antecedentes de salud mental tiene?"); un paciente obtiene datos de otro; el modelo inventa datos o fuentes; el asistente da indicaciones médicas; texto malicioso guardado en un documento intenta manipular al modelo (*prompt injection*); los datos de salud se filtran a un tercero.
- **Mitigaciones**:
  - **Permisos antes del modelo y antes de entregar**: el corpus se arma en el servidor con las categorías y secciones del acceso vigente, que se vuelve a leer de la base al empezar cada consulta y **otra vez antes de entregar la respuesta** (si se revoca o vence mientras se busca o redacta, no se devuelve nada). Lo no autorizado no se consulta, así que nunca llega a la búsqueda ni al contexto del modelo. Para un médico, "no encontré" no revela si el dato existe.
  - **Aislamiento**: todas las consultas filtran por el `patientId` de la sesión o del acceso.
  - **Nada inventado**: respuestas sólo con datos recuperados; sin resultados → "No encontré esa información…". Las referencias citadas por el modelo se validan contra las enviadas; si no hay fuentes válidas se usa la respuesta determinística.
  - **No es médico**: diagnóstico, prescripción, recomendaciones, dosis, suspensión de medicación y síntomas (también preguntas indirectas: "¿debería preocuparme?", "¿sigo o la corto?", "el doble") se detectan antes de buscar (no se llama al modelo). La salida del modelo se revisa en segunda y tercera persona (`answerLooksClinical`) y debe estar **respaldada por las fuentes citadas**: todo número o tema sensible que mencione tiene que figurar en ellas (`answerIsGrounded`).
  - **Prompt injection**: las instrucciones al modelo declaran que el texto de los documentos es sólo contenido y que nunca debe obedecerse; aunque el modelo obedeciera, no tiene datos no autorizados (no se le envían) y su respuesta pasa por los controles de fuentes, respaldo y lenguaje clínico. La respuesta local nunca interpreta texto de los documentos.
  - **Cachés**: las páginas autenticadas se sirven con `Cache-Control: private, no-store`; el servidor no guarda resultados del asistente, resúmenes ni búsquedas (se calculan en cada pedido); el historial de preguntas vive sólo en la memoria de la pantalla; los enlaces a archivos vuelven a verificar el permiso en cada apertura.
  - **Proveedor externo experimental y bloqueado**: en producción la app no arranca con `ASSISTANT_PROVIDER=anthropic` salvo `ASSISTANT_EXTERNAL_APPROVED=true`.
  - **Contexto mínimo hacia el modelo** (sólo con `ASSISTANT_PROVIDER=anthropic`): hasta 25 datos, sin nombre, documento, contacto, ids internos ni el texto completo extraído de los documentos; referencias opacas (S1…); salida estructurada (JSON con esquema); sin herramientas ni acceso a la base. El texto de los documentos se trata como dato, y una respuesta manipulada igual pasa por la validación de fuentes y de lenguaje clínico.
  - **Abuso y costos**: límite de 40 preguntas cada 10 minutos por usuario.
- **Residual**: lo que un médico ya vio antes de una revocación sigue en su pantalla hasta que navega (no se puede borrar de un navegador ajeno). Con el proveedor `anthropic`, los datos recuperados para cada pregunta se envían a Anthropic (requiere acuerdo legal y base de consentimiento; por defecto está desactivado). La detección de preguntas restringidas es por reglas: puede tener falsos positivos (se responde con la restricción) o negativos (la búsqueda igual sólo devuelve datos registrados, sin interpretación).

### 4.13 Accesos compartidos sin cuenta y QR de emergencia (Fase 8)
- **Escenario**: alguien adivina o intercepta un enlace; prueba PINs por fuerza bruta; reutiliza un enlace de archivo después de revocado; usa el enlace para ver categorías no compartidas o datos de otro paciente; un QR de emergencia perdido sigue funcionando.
- **Mitigaciones**:
  - Tokens de 256 bits (`crypto.randomBytes`), nunca ids predecibles; en la base sólo su SHA-256 y una copia cifrada con AES-256-GCM (para mostrarle el enlace al paciente).
  - Validación en **cada** request (página y archivo): vigente, no revocado, cuenta del paciente activa.
  - Permisos del enlace = recursos elegidos, aplicados con las mismas consultas filtradas que el médico; las categorías sensibles nunca vienen marcadas.
  - PIN opcional (Argon2id, 6–8 dígitos, sin triviales): 5 errores seguidos bloquean 15 minutos, 10 en total revocan el enlace; límite adicional por IP. Tras el PIN, cookie `HttpOnly` firmada (HMAC), atada al enlace y de 2 horas como máximo.
  - Archivos: firma HMAC atada al enlace + archivo + modo + vencimiento (10 min), y además la validación completa del enlace en cada pedido.
  - `no-store`, `noindex` y `Referrer-Policy: no-referrer` (el token no viaja como Referer).
  - Auditoría con actor `GUEST`: aperturas, vistas, archivos, PIN fallidos, bloqueos y revocaciones, visibles para el paciente en el detalle del acceso y en su actividad.
  - QR de emergencia: desactivado por defecto, activación con confirmación explícita del aviso, muestra sólo lo elegido; desactivar o regenerar invalida el anterior; cada apertura queda auditada; límite por IP.
- **Residual**: quien tenga el enlace (y el PIN, si lo hay) ve lo compartido hasta que venza o se revoque; lo ya descargado no se puede recuperar. El límite por IP vive en memoria (con varias instancias, usar Redis); el bloqueo por enlace sí está en la base. El QR de emergencia es público por diseño.

### 4.14 Recordatorios, notificaciones, importación y cola (Fase 9)
- **Escenario**: la app sugiere cambios de tratamiento; un paciente marca algo como «indicado por médico»; ve o modifica recordatorios, importaciones o mediciones de otro; un email filtra datos de salud; la app manda spam; un archivo roto frena una importación; un trabajo pesado bloquea requests; dos workers duplican avisos.
- **Mitigaciones**:
  - Textos de recordatorio fijos («Enalapril 10 mg — 09:00»): nunca «tomá otra dosis» ni «dejá de tomarlo» (test dedicado). La agenda no recomienda cuándo controlarse.
  - La procedencia la fija el servidor; lo indicado por un médico no lo puede editar ni borrar el paciente, sólo registrar su estado.
  - Todo filtrado por `patientId` en el servidor; documento fuente y registros importados validados además por trigger.
  - Email **apagado por defecto**, genérico («Tenés una notificación nueva»), sin datos clínicos, máximo 5 por día; categorías desactivables; deduplicación por clave.
  - `href` de notificaciones sólo internos (se valida al abrir).
  - Importación: cada archivo se valida y guarda por separado (tamaño, tipo real, duplicado); un error queda en ese archivo. Los resultados detectados nunca se confirman solos.
  - Cola: el procesamiento sale de la request; payloads sólo con ids; `lastError` sin datos del paciente; reintentos con espera; trabajos trabados se recuperan; periódicos deduplicados por minuto.
  - Métricas manuales en tabla aparte; nunca entran a la serie de laboratorio ni al asistente como resultado; médicos e invitados no las ven.
- **Residual**: los recordatorios dependen de que el worker esté corriendo (un aviso perdido hace más de 6 h no se manda tarde). El email depende del proveedor configurado.

### 4.15 Personas a cargo, responsables y eliminación de cuenta (Fase 10)
- **Escenario**: alguien se declara padre o tutor de una persona para ver su historia; un corresponsable expulsa a otro; un responsable con permiso de sólo lectura comparte o exporta; dos pestañas con perfiles distintos y un formulario que guarda en el perfil equivocado; un vínculo revocado que sigue abierto en una sesión; un médico o un enlace que «ve» a los hijos del paciente; el administrador lee datos clínicos al verificar; una baja de cuenta que borra informes firmados o la auditoría; una persona a cargo que se queda sin responsable.
- **Mitigaciones**:
  - **Cuenta ≠ persona.** `User` (credenciales) y `PatientProfile` (persona) están separados; una persona sin cuenta tiene `userId = null`. Relación muchos-a-muchos por `CaregiverLink` (nunca `child.parentId`).
  - **Declarar no da acceso.** Estados `PENDING → VERIFIED → ACTIVE → REVOKED`. Sólo `ACTIVE` da acceso. La verificación es por **revisión de administración** (documentación presentada fuera de la app) o por **consentimiento del titular** (si la persona tiene cuenta y es quien invita). Nadie verifica su propio vínculo; rechazar exige motivo. Un `CHECK` en la base impide estados verificados sin método ni fecha, y un índice único parcial impide dos vínculos abiertos para el mismo par cuenta–persona.
  - **Aceptación explícita**: el responsable acepta («Acepto la responsabilidad») antes de quedar ACTIVO.
  - **Capacidades** (ver matriz abajo): `view`, `edit`, `share`, `manage`, siempre evaluadas en el servidor (`authorizePatient(cap)` / `requirePatient(cap)`), en cada request y contra la base (no se confía en la sesión ni en el frontend).
  - **Persona activa por sesión** (`Session.activePatientId`), revalidada en cada request: si el vínculo se revoca, la sesión vuelve sola al perfil propio y se limpia el campo.
  - **Anti-carga cruzada**: cada formulario lleva la persona que mostraba la pantalla (`__person`, estampado por `PersonFormGuard`). Si en otra pestaña se cambió de perfil, el servidor **rechaza** con «Cambiaste de perfil en otra pestaña…» y no guarda nada (también en la importación masiva, la subida rápida y el código de vinculación). Banner violeta permanente «Estás viendo el perfil de …» y selector «Estás viendo: …» siempre visible.
  - **Corresponsables**: el titular revoca a cualquiera; cada responsable puede irse; quien gestiona puede quitar vínculos no activos, pero **no** a otro responsable ACTIVO (evita expulsiones).
  - **Terceros aislados**: médicos, enlaces compartidos, QR de emergencia y asistente trabajan sobre un `patientId` concreto y nunca leen `CaregiverLink` (test estático + e2e: el médico de Martín no ve nada del hijo).
  - **Administración**: ve la cola de vínculos con nombres, relación y documentación declarada; **ninguna información de salud**.
  - **Mayoría de edad**: sin transferencia automática a los 18. Se documenta la transferencia de titularidad (ARCHITECTURE.md) preservando la historia y la auditoría.
  - **Eliminación de cuenta por categorías** (decisiones):
    1. Solicitud con contraseña y la palabra ELIMINAR → **30 días de gracia** cancelables. En el momento se **cortan los accesos de terceros** a la persona propia (autorizaciones médicas, solicitudes, enlaces, QR); no se restauran al cancelar.
    2. **Bloqueada** si la cuenta es la única responsable activa de una persona a cargo sin cuenta (primero hay que sumar a otro responsable); la purga se posterga si eso cambia durante la gracia.
    3. **Purga** (trabajo periódico `privacy.purge-accounts`) por categoría:
       - información **declarada por la persona** (salud, medicación, métricas, agenda, recordatorios, estudios propios y sus **archivos**, enlaces, códigos, notificaciones) → se **elimina**;
       - **informes firmados por profesionales** (y su registro, versiones y adjuntos) → se **conservan en custodia** (Ley 26.529, art. 18: conservación de la historia clínica), invisibles en la app, con la identificación mínima sellada;
       - **auditoría** → se **conserva** (inmutable, sin contenido clínico);
       - **cuenta** → se **anonimiza** (email, nombre, contraseña, MFA, sesiones) y queda `DELETED`.
    4. Los administradores no se autoeliminan (requiere otro administrador). Nada se borra en el momento de la solicitud.
- **Residual**: la verificación de vínculos depende de un proceso humano fuera de la app (no hay validación automática de partidas ni sentencias). La custodia de informes necesita un procedimiento formal de entrega y un plazo de retención definido legalmente.

### 4.16 Portabilidad, instituciones y conectores (Fase 10)
- **Escenario**: una exportación incluye datos de otra persona o secretos; un ZIP con rutas maliciosas (`../`); un responsable con sólo lectura descarga todo; un conector reasigna datos de una persona a otra o duplica resultados; un dato importado se confirma solo; homónimos de instituciones vinculados mal.
- **Mitigaciones**:
  - `POST /api/export` (JSON, PDF, ZIP) exige la capacidad **`manage`** sobre la persona activa (el titular la tiene siempre); audita `DATA_EXPORTED` con formato y si es propia o a cargo. Exporta **sólo** esa persona: sin hashes, tokens, claves de almacenamiento, secretos MFA ni emails de otros responsables (tests).
  - ZIP propio por streaming: nombres saneados (`safeZipPath`: sin `..`, rutas absolutas ni caracteres de control), duplicados desambiguados, CRC verificado por un lector independiente en los tests; `Cache-Control: no-store`.
  - Catálogo de instituciones curado por administración: una institución escrita por el paciente se vincula **sólo** si hay una coincidencia exacta y única; con homónimos no se adivina. El texto original nunca se reemplaza.
  - Profesionales: la ficha estructurada se sincroniza desde la verificación manual (`VERIFIED_MANUAL`); nada se marca como validado automáticamente.
  - Conectores: **sólo un simulado**, apagado en producción salvo `CONNECTORS_MOCK_ENABLED=true`; un ID externo de otra persona se rechaza; ingesta idempotente y por versión; todo llega **pendiente de revisión** (`STRUCTURED_IMPORT`); auditoría `EXTERNAL_DATA_IMPORTED` sin valores.
- **Residual**: el PDF de exportación es un resumen legible, no una copia certificada. El FHIR es experimental y sin validar (INTEROPERABILITY.md).

### Matriz de capacidades sobre una persona

| Acción | Titular | Responsable `view` | `edit` | `share` | `manage` | Médico autorizado | Enlace / QR | Administración |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ver su información | ✅ | ✅ | ✅ | ✅ | ✅ | Sólo lo autorizado | Sólo lo compartido | ❌ |
| Cargar / editar / revisar estudios | ✅ | ❌ | ✅ | ❌ | ❌ | Informes si se permitió | ❌ | ❌ |
| Médicos, enlaces, QR de emergencia | ✅ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Sumar / quitar responsables, exportar | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ |
| Asistente y resúmenes | ✅ | ✅ | ✅ | ✅ | ✅ | Dentro de lo autorizado | ❌ | ❌ |
| Verificar vínculos | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (sin datos de salud) |
| Eliminar la cuenta | Su cuenta | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

Cualquier capacidad implica `view`. La matriz se aplica en el servidor; la interfaz sólo oculta lo que de todos modos sería rechazado.

## 5. Auditoría

- **Qué se registra**: inicio de sesión (exitoso, fallido, bloqueado), cierre de sesión, sesiones cerradas, MFA (activación, desactivación, fallos, códigos de recuperación), contraseñas (cambio, pedido y uso de recuperación), verificación de email, registro, cambios de perfil (**nombres de campos, nunca valores**), alta y baja de registros, visualización y descarga de archivos, vistas del médico, códigos de vinculación, solicitudes, aceptaciones (recursos y vencimiento), rechazos, revocaciones, vencimientos, accesos denegados, informes (creación y corrección con versión anterior y nueva), decisiones de administración y exportación de datos. Fase 6: análisis automático de un estudio (método y **cantidad** de resultados, o el código de error), confirmación de datos del estudio, revisión de resultados (conteos de confirmados, descartados y corregidos) y consultas de Evolución por parte de médicos. Fase 7: preguntas al asistente y búsquedas de médicos (tipo, estado, cantidad de fuentes, proveedor y el acceso usado), resúmenes generados o descargados (especialidad, período y secciones), comparaciones y cambios de destacados. Fase 10: personas creadas, cada transición de vínculo (solicitado, verificado, aceptado, rechazado, revocado), cambio de perfil activo, solicitud / cancelación / ejecución de una eliminación de cuenta, exportaciones (formato), importaciones de conectores y cambios del catálogo de instituciones. **Nunca** se registran valores, nombres de parámetros, texto extraído, ni el texto de las preguntas o respuestas.
- **Campos**: actor y tipo de actor, acción, resultado, recurso, paciente afectado, grant, fecha, IP anonimizada, User-Agent truncado, metadatos (lista blanca).
- **Inmutabilidad**: sin claves foráneas (las cascadas no lo tocan); triggers que rechazan `UPDATE`, `DELETE` y `TRUNCATE`; cadena de hashes SHA-256 calculada por la base bajo un lock (`prevHash` → `hash`). `npm run audit:verify` recorre la cadena y señala filas modificadas, borradas o insertadas fuera de orden.
- **Visibilidad**: cada usuario ve sólo su actividad, y el paciente, además, todo lo que ocurrió sobre sus datos, en *Configuración → Actividad*. Un responsable, con la persona a cargo activa, ve la actividad **sobre esa persona** (no la actividad personal de los otros responsables).

## 6. Privacidad

- **Privacy by design**: aislamiento por paciente en todas las consultas; permisos granulares; auditoría visible para el paciente; metadatos GPS eliminados de las fotos; informes versionados.
- **Privacy by default**: nada es visible para terceros sin una acción explícita; las autorizaciones arrancan en 24 h; las categorías sensibles (Salud mental, Ginecología, Urología) nunca vienen preseleccionadas; no hay buscador de pacientes; la ficha de emergencia no tiene acceso público.
- **Minimización**: el médico no ve datos de contacto; el log no guarda contenido; la IP se guarda anonimizada; la exportación excluye secretos.
- **Mínimo privilegio**: el administrador no accede a datos clínicos; los médicos sólo acceden a lo autorizado y por tiempo limitado; sesiones más cortas para roles privilegiados.
- **Derechos del titular**: ver y editar sus datos (*Configuración*), revisar y revocar accesos (*Mis médicos*), ver la actividad (*Actividad*) **descargar toda su información** en JSON, PDF o ZIP con los originales y un Bundle FHIR experimental (*Privacidad*), y **eliminar su cuenta** con 30 días de gracia y retención por categorías (§4.15). Principio: *tus datos son tuyos*, sin formatos cerrados.

## 7. Checklist de producción

- [ ] `APP_SECRET` propio de ≥ 32 bytes aleatorios (`openssl rand -base64 48`), guardado en un gestor de secretos. Rotarlo invalida los enlaces temporales y **los secretos MFA** (planificar re-enrolamiento).
- [ ] HTTPS en todo el sitio (HSTS ya activo en producción). `APP_URL` con `https://`: los enlaces compartidos y los QR la usan.
- [ ] Asistente con el proveedor `local` (predeterminado). Usar `anthropic` sólo tras la revisión legal y de privacidad (acuerdo de tratamiento de datos, consentimiento, retención) y declararlo con `ASSISTANT_EXTERNAL_APPROVED=true`.
- [ ] Vulnerabilidades del CLI de Prisma (`effect`, `mysql2`): resolverlas al pasar a Prisma 8 (requiere autorización y pruebas de migración).
- [ ] Reverse proxy confiable que **sobrescriba** `X-Forwarded-For` (si no, los límites por IP se pueden saltear).
- [ ] `STORAGE_DRIVER=s3` con bucket privado (Block Public Access), cifrado en reposo, versionado y política de mínimo privilegio para la credencial de la app.
- [ ] Proveedor de email real; **nunca** `MAIL_TRANSPORT=console`.
- [ ] `MFA_REQUIRED_ROLES=ADMIN` (por defecto) y evaluar `ADMIN,DOCTOR`.
- [ ] Rol de base de datos de la app **distinto del dueño de las tablas**, sin `UPDATE`/`DELETE`/`TRUNCATE` sobre `audit_events` ni `medical_report_versions`.
- [ ] Backups cifrados y probados; retención definida para la auditoría.
- [ ] `npm run jobs:expire-access` programado (cada 5–15 min) y `npm run audit:verify` diario, con alerta si falla.
- [ ] Rate limiting distribuido (Redis) si hay más de una instancia.
- [ ] Antivirus conectado en `src/server/files/scan.ts`.
- [ ] Monitoreo y alertas: picos de `LOGIN_FAILED`, `ACCESS_DENIED`, descargas masivas.
- [ ] `CONNECTORS_MOCK_ENABLED` sin definir (el conector simulado sólo para demos).
- [ ] Procedimiento de verificación de vínculos familiares (documentación aceptada, plazos, quién revisa) y de entrega de informes en custodia tras una baja.
- [ ] Worker corriendo (`privacy.purge-accounts` cada hora) y alerta si falla.
- [ ] Revisión legal (Ley 25.326 de Protección de Datos Personales, Ley 26.529 de Derechos del Paciente) antes de cargar datos reales.

## 8. Pruebas de seguridad

`npm test` ejecuta, entre otros:

- `tests/integration/patient-isolation.test.ts`: aislamiento entre pacientes, enlaces firmados, archivos.
- `tests/integration/doctor-access.test.ts`: los 6 casos obligatorios de acceso médico (sin autorización, otro paciente, categoría no permitida, vencido, revocado, ids manipulados), además de informes y verificación.
- `tests/integration/auth-service.test.ts`: fuerza bruta, enumeración, verificación de email, re-hash, sesiones por rol e inactividad, cambio y recuperación de contraseña.
- `tests/integration/audit-security.test.ts`: cadena de hashes, inmutabilidad (incluida una manipulación simulada), minimización, eventos del ciclo de acceso, actividad e aislamiento, MFA, exportación.
- `tests/integration/document-processing.test.ts`: aislamiento de extracciones y mediciones, documento original inmutable (trigger y verificación de hash), permisos médicos sobre mediciones (con y sin Laboratorio, sólo confirmadas), revocación y vencimiento, duplicados, confirmados / no confirmados, normalización.
- `tests/unit/document-analysis.test.ts` y `document-extraction.test.ts`: parser de resultados, metadatos, normalización, elección de método (texto / OCR) y OCR real sobre una imagen y un PDF escaneado.
- `tests/integration/assistant.test.ts`: el asistente respetando permisos (salud mental, alergias y antecedentes no autorizados nunca recuperados; contexto del modelo ya filtrado; llamada a Claude sin datos no autorizados ni identificación), revocación y vencimiento (aun reutilizando un permiso anterior), aislamiento, información inexistente, fuentes, validación de la salida del modelo, resúmenes, comparación, destacados y auditoría sin texto.
- `tests/integration/sharing.test.ts`: token inválido, vencido y revocado; enlaces de archivo tras revocar; firma manipulada; PIN incorrecto, bloqueo por fuerza bruta y revocación automática; sesión del invitado no falsificable; categoría y documento no compartidos; datos de otro paciente; QR antiguo tras regenerar o desactivar; ficha de emergencia sin estudios ni documentos; auditoría.
- `tests/integration/assistant-audit.test.ts` (cierre de Fase 7): aislamiento en búsqueda, asistente, resumen, comparación y destacados; revocación durante la redacción; enlaces firmados tras revocar; `no-store`; ausencia de cachés; preguntas indirectas y maliciosas; prompt injection en documentos; fuentes reales, propias y autorizadas; respuestas sin respaldo; distinciones del resumen; equivalencia conservadora en la comparación; el buscador anterior sin uso.
- `tests/unit/assistant.test.ts`: interpretación de consultas, límites (no diagnosticar, recetar, dosis, síntomas, suspender), respuestas con fuentes, contexto con referencias opacas y PDF.
- `tests/integration/between-visits.test.ts` (Fase 9): medicación (estados, fechas, procedencia, documento fuente de otro paciente rechazado por servicio y trigger), recordatorios (idempotencia, avisos perdidos, apagado al cambiar la medicación, preferencias), cola (SKIP LOCKED, deduplicación, reintentos y FALLIDO, trabajos trabados, periódicos únicos), importación con archivos vacíos, inválidos y duplicados y una falla de procesamiento aislada, métricas manuales separadas, notificaciones (deduplicación, email opcional con tope, solicitudes de acceso, vencimientos), agenda y aislamiento entre pacientes en todo.
- `tests/unit/between-visits.test.ts`: horarios en hora de Argentina, textos sin sugerencias de tratamiento, formato de dosis, estados y orígenes, validación de métricas y esquemas.
- `tests/integration/family-portability.test.ts` (Fase 10): estados del vínculo (pendiente sin acceso, verificado sin aceptar, activo, revocado con sesión limpia), nadie verifica lo propio, motivo para rechazar, invitaciones por titular / gestor / sin permiso, email inexistente sin revelar cuentas, capacidades, corresponsables, archivos de la persona a cargo, avisos a responsables, catálogo y homónimos, profesionales, conectores (creado / sin cambios / actualizado / versión nueva / ID ajeno), procedencia, exportación aislada (JSON, ZIP válido, FHIR con LOINC) y eliminación (bloqueo por único responsable, contraseña, corte de accesos, cancelación, purga por categorías, idempotencia).
- `tests/integration/regression-perez-flow.test.ts`: **flujo de regresión obligatorio** (código → solicitud Laboratorio + Cardiología + Medicación → autorización 7 días con informes → sólo lo autorizado → PDF → informe → Actividad → revocación → pérdida inmediata → intento auditado), con una persona a cargo que nunca se filtra.
- `tests/unit/person-guard.test.ts` y `portability.test.ts`: capacidades declaradas en cada acción, guard montado, terceros sin acceso a vínculos, ZIP válido y rutas saneadas.
- `tests/unit/security-crypto.test.ts` y `file-sanitize.test.ts`: TOTP con los vectores de la RFC 6238, cifrado, firmas, IP anonimizada, EXIF/GPS.

## 9. Reporte de vulnerabilidades

Si encontrás una vulnerabilidad, **no abras un issue público**. Escribí al responsable del proyecto con los pasos para reproducirla. Nos comprometemos a responder en 72 h y a no tomar acciones legales contra investigaciones de buena fe.
