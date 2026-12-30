# Arquitectura

## Visión general

Vitalia es una aplicación web monolítica en **Next.js 16 (App Router)**. El mismo proyecto renderiza la interfaz (Server Components), recibe las acciones de los formularios (Server Actions) y expone dos endpoints HTTP (archivos y exportación). La persistencia es **PostgreSQL** a través de **Prisma 7**; los archivos médicos viven en un **storage privado** intercambiable (disco local o S3).

```
Navegador ──HTTPS──▶ proxy.ts (CSP con nonce + chequeo optimista de sesión)
                        │
                        ▼
              App Router (Server Components / Server Actions / Route Handlers)
                        │   ← autorización SIEMPRE acá (DAL + política de acceso)
                        ▼
              Servicios de dominio (src/server/*)  ──▶  Auditoría (append-only)
                        │                      │
                        ▼                      ▼
                   PostgreSQL            Storage privado (local / S3)
```

Principios:

1. **El servidor es la única fuente de verdad para autorizar.** La UI sólo muestra u oculta; cada página, acción y endpoint vuelve a verificar.
2. **El dueño de los datos sale de la sesión**, nunca de la URL o del formulario (`patientId`, `userId`).
3. **Consultas mínimas**: cada consulta pide sólo los campos y recursos que el usuario puede ver.
4. **Servicios independientes de Next.js** (no leen cookies ni headers) para poder testearlos en aislamiento.
5. **Sin complejidad innecesaria**: un único proceso y sin colas ni microservicios. Lo que haga falta para escalar está documentado (rate limit distribuido, S3).

## Estructura de carpetas

```
prisma/
  schema.prisma            Modelo de datos (ver DATABASE.md)
  migrations/              Migraciones SQL versionadas (incluye triggers de inmutabilidad)
  seed.ts                  Datos de demostración (ficticios)
scripts/                   audit-verify, expire-access
src/
  proxy.ts                 CSP con nonce por request + redirección optimista sin cookie
  app/
    page.tsx               Landing
    (auth)/                login (+ MFA), registro, verificación de email, recuperación
    (app)/                 Área autenticada (layout con barra lateral / barra inferior móvil)
      patient/             Inicio, Mi salud, Estudios, Historial, Mis médicos, Emergencia, Buscar
      doctor/              Panel, vista de paciente autorizado, registros, informes
      admin/               Resumen, usuarios, verificación de médicos
      settings/            Datos personales, Seguridad, Privacidad, Actividad
    api/files/[fileId]/    Entrega de archivos (sesión + permiso + enlace firmado)
    api/export/            Exportación de datos personales (POST, mismo origen)
  features/<dominio>/      UI + schemas (Zod) + server actions por dominio:
                           auth, patient, health, records, access, doctor, admin, settings
  server/                  Lógica de servidor (nunca llega al navegador: "server-only")
    auth/                  sesiones, cookies, DAL, servicio de autenticación, MFA/TOTP, rate limit
    access/                política de acceso médico, códigos, solicitudes/grants, vista del médico, vencimientos
    medical/               registros, Mi salud, historial, búsqueda, informes, instituciones
    audit/                 registro de auditoría, contexto de request, "Actividad de mi cuenta"
    files/                 validación, limpieza de metadatos, URLs firmadas, control de acceso, antivirus (hook)
    storage/               drivers local y S3
    crypto/                HKDF, HMAC, AES-256-GCM
    documents/             Fase 6: procesamiento de estudios
      extraction/          DocumentExtractionService (contrato) + proveedores locales: unpdf (texto/render de PDF), Tesseract (OCR)
      analysis/            lógica pura: metadatos propuestos, resultados de laboratorio, números, conceptos normalizados
      process.ts           pipeline UPLOADED → PROCESSING → READY_FOR_REVIEW / FAILED
      review.ts            revisión del paciente (datos del estudio, confirmar / descartar / corregir resultados)
      measurements.ts      lecturas de Evolución (paciente y médico, con filtro de permisos)
      duplicates.ts        mismo archivo (hash) y posibles duplicados (fecha, institución, título)
    assistant/             Fase 7: buscador unificado, "Preguntale a tu historial", resúmenes, comparación, destacados
      corpus.ts            ÚNICA puerta de lectura: datos del paciente filtrados por permisos (paciente / médico)
      query.ts             interpretación de consultas en lenguaje natural (fechas, "último", sinónimos, tipos)
      search-engine.ts     búsqueda determinística sobre el corpus autorizado
      guardrails.ts        límites: no diagnosticar, no recetar, no dosis, no síntomas, no suspender medicación
      compose.ts           redacción determinística con fuentes (proveedor por defecto y respaldo)
      model-claude.ts      redacción opcional con Claude (contexto mínimo, referencias opacas, salida estructurada)
      assistant.ts         orquestación: revalida el acceso, restringe, busca, redacta, valida fuentes, audita
      summary.ts / summary-pdf.ts   "Preparar consulta" y su PDF
      compare.ts / favorites.ts      comparar estudios, información destacada
    sharing/               Fase 8: accesos para profesionales externos y QR de emergencia
      links.ts             crear, listar, revocar y resolver enlaces; PIN con bloqueo; sesión del invitado
      guest.ts             lecturas del invitado (mismas consultas filtradas que el médico) y archivos
      emergency.ts         QR de emergencia: activar, desactivar, regenerar y ficha pública
      tokens.ts / qr.ts    tokens de 256 bits, PIN y QR (sólo la URL)
    privacy/               exportación de datos
    patient/, doctor/      contexto de paciente / médico para páginas y acciones
  components/              UI compartida (botones, campos, tarjetas, diálogos, estados vacíos, navegación)
  lib/                     Utilidades puras (formato, texto, jurisdicciones, nombres de cookies)
tests/
  unit/                    Lógica pura y criptografía
  integration/             Servicios contra PostgreSQL real (aislamiento, acceso médico, auditoría…)
docs/DEMO.md               Guion de demostración
```

## Flujo de una request

**Página** (por ejemplo `/doctor/patients/[patientId]`):

1. `proxy.ts` agrega la CSP con nonce y, si no hay cookie, redirige a `/login`.
2. El layout `(app)` llama a `requireUser()`: valida la sesión contra la base (vencimiento absoluto y por inactividad, usuario activo).
3. La página llama a `requireDoctorAccess(patientId)`: médico verificado y **acceso vigente** según `src/server/access/policy.ts`. Sin acceso → 404 con un mensaje claro, y el intento queda auditado.
4. Las consultas (`doctor-view.ts`) piden a la base sólo las secciones y categorías permitidas.
5. La vista queda auditada (`PATIENT_SUMMARY_VIEWED`) y el paciente la ve en su actividad.

**Server action** (por ejemplo, aprobar una solicitud):

1. `authorizePatient()`: sesión + rol `PATIENT`, y deriva el `patientId` de la sesión.
2. Validación con Zod (los mismos esquemas que usa el formulario).
3. Servicio de dominio (transacción) y luego auditoría.
4. `revalidatePath`, más `redirect` con un aviso de éxito, o un `FormState` con errores por campo.
5. `withFormErrors` convierte errores inesperados (por ejemplo, la base caída) en un mensaje amable.

**Archivo** (`GET /api/files/[id]?exp&sig`): sesión, permiso (dueño o médico con VIEW sobre la categoría), firma HMAC atada a usuario y archivo vigente, y auditoría. Después se lee el storage y se responde con `no-store`, `nosniff` y CSP `default-src 'none'`.

## Procesamiento de estudios (Fase 6)

```
Subida ─▶ validación + hash original ─▶ storage (write-once) ─▶ MedicalRecord + MedicalFile + DocumentExtraction(UPLOADED)
                                                                   │  after(): segundo plano
                                                                   ▼
             verifica sha256 del storage ─▶ DocumentExtractionService.extract()
                                              ├─ PDF con texto → unpdf (PDF_TEXT)
                                              └─ foto / PDF escaneado → render + Tesseract (OCR)
                                                                   ▼
                     analyzeDocumentText(): metadatos propuestos + resultados de laboratorio + concepto normalizado
                                                                   ▼
                     DocumentExtraction(READY_FOR_REVIEW) + MedicalMeasurement(PENDING)   ── o FAILED (el estudio sigue igual)
                                                                   ▼
                     Revisión del paciente: confirma datos del estudio y cada resultado ─▶ CONFIRMED ─▶ Evolución
```

Decisiones:

- **El original es la fuente primaria.** Nunca se reescribe: storage write-once, trigger `medical_files_immutable` y verificación del hash antes de analizar. Lo extraído vive en otras tablas.
- **Proveedor reemplazable.** Todo depende de la interfaz `DocumentExtractionService` (`src/server/documents/extraction/types.ts`). La implementación por defecto es local (sin red: el modelo de OCR en español viene en un paquete npm), así que ningún documento sale del servidor. Se configura con `DOCUMENT_EXTRACTION`, `OCR_PROVIDER` y `OCR_MAX_PAGES`.
- **Nada es definitivo sin revisión.** Las propuestas no modifican el registro hasta que el paciente confirma, y las mediciones nacen `PENDING`. Sólo las `CONFIRMED` aparecen en Evolución y las ven los médicos.
- **Análisis puro y determinístico.** `src/server/documents/analysis/` no usa base ni red: se testea con texto y se reutiliza en el seed.
- **Normalización con conservación.** Se guarda siempre el nombre original y, aparte, el concepto (`MeasurementConcept`, con sinónimos en la base y columnas LOINC/SNOMED listas para completar).
- **Sin interpretación clínica.** Sólo se indica "Fuera del rango informado por el laboratorio" comparando con la referencia impresa.
- **Mismos permisos.** Las mediciones heredan la categoría de su registro; las consultas del médico filtran por categorías con `VIEW` en la base de datos.
- **Segundo plano sin colas.** El análisis corre con `after()` en el mismo proceso; un análisis interrumpido se puede reintentar (y uno "colgado" se retoma pasados 10 minutos).

## Asistente sobre el historial (Fase 7)

```
Pregunta ─▶ guardrails (diagnóstico, receta, dosis, síntomas, suspender) ─▶ respuesta fija + datos relacionados
    │
    ▼
freshScope(): paciente = sus datos · médico = acceso RE-LEÍDO de la base (revocado/vencido → nada)
    │
    ▼
loadCorpus(scope): consulta SÓLO categorías/secciones autorizadas · mediciones sólo confirmadas
    │
    ▼
parseQuery + searchCorpus  ─▶  sin resultados → "No encontré esa información…"
    │
    ▼
composeAnswer (determinístico)  ─┐
Claude (opcional) con ≤25 datos ─┴▶ validación: refs enviadas, sin lenguaje clínico ─▶ respuesta + fuentes
    │
    ▼
audit(ASSISTANT_QUERIED): tipo, estado, cantidad de fuentes, proveedor (nunca el texto)
```

Decisiones:

- **El permiso se aplica antes que todo lo demás.** El buscador, el asistente, el resumen y la comparación leen únicamente del corpus del alcance; para un médico, el corpus nunca contiene categorías o secciones no autorizadas, así que ni la búsqueda ni el modelo pueden verlas.
- **Funciona sin IA externa.** La interpretación de consultas y la redacción son determinísticas; Claude es un proveedor opcional que sólo mejora la redacción.
- **Nada sin fuente.** Cada respuesta lleva las fuentes que la sostienen; las referencias que devuelve el modelo se validan contra lo enviado, y sin fuentes válidas se usa la respuesta determinística.
- **No es un médico.** Las preguntas restringidas se cortan antes de buscar y nunca llegan al modelo; la salida del modelo también se revisa.
- **Resúmenes y comparación determinísticos.** Seleccionan y ordenan datos existentes (sin modelo de lenguaje) y nunca interpretan.

## Compartir con profesionales externos (Fase 8)

Alternativa al código de vinculación, que se mantiene sin cambios:

```
Paciente elige recursos + duración (+ PIN) ─▶ token 256 bits ─▶ share_links (hash + copia cifrada)
                                                        │
Profesional abre /s/<token> ─▶ resolveShareToken (en CADA request: vigente, no revocado)
        │ con PIN: verifySharePin (5 errores → bloqueo 15 min; 10 → revocado) ─▶ cookie firmada (máx. 2 h)
        ▼
  mismas lecturas filtradas que el médico (permisos = recursos del enlace) ─▶ auditoría GUEST
        │
  /s/<token>/files/<id>?exp&sig ─▶ enlace vigente + PIN + archivo del paciente + categoría compartida + firma
```

- **Sin URLs públicas de archivos**: el enlace compartido no cambia el storage; cada archivo se autoriza en el servidor.
- **Revocación inmediata**: como todo se valida contra la base en cada request, revocar corta la página y los archivos ya firmados.
- **Sin navegación**: las páginas `/s/...` tienen su propio layout, sin menú ni enlaces al resto de la app.
- **QR de emergencia** (`/e/<token>`): opcional, se activa con confirmación explícita, muestra sólo lo elegido de la ficha (nunca estudios, historial ni documentos) y se invalida al desactivar o regenerar.
- **Encabezados**: `no-store`, `X-Robots-Tag: noindex` y `Referrer-Policy: no-referrer` en las rutas con token.

## Entre consultas (Fase 9)

- **Cola de trabajos** (`src/server/jobs/`): tabla `jobs` en la misma PostgreSQL, sin infraestructura nueva. `enqueueJob` (con `dedupeKey`), `claimJobs` (`UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`), reintentos con espera 30 s · 4ⁿ⁻¹, trabajos trabados (> 10 min) se vuelven a tomar. El worker arranca dentro del servidor de Next desde `src/instrumentation.ts` (salvo `JOBS_WORKER=off`) o como proceso aparte con `npm run jobs:work`. Tipos: `document.process` (OCR + extracción, antes `after()`), `reminders.tick` (cada minuto) y `alerts.access-expiry` (cada 5 minutos).
- **Medicación** (`src/server/medical/medications.ts`): estados, procedencia fijada en el servidor, documento fuente; al dejar de ser actual apaga sus recordatorios.
- **Recordatorios** (`src/server/reminders/`): horarios puros en hora de Argentina (`schedule.ts`), texto fijo (`src/features/reminders/text.ts`), `runDueReminders` idempotente.
- **Notificaciones** (`src/server/notifications/`): `notify()` aplica preferencias, deduplica y, si el usuario lo pidió, manda un email genérico con tope diario. Las crean el procesamiento de estudios, la importación (una sola al terminar), las solicitudes de acceso, los recordatorios y los avisos de vencimiento.
- **Importación masiva** (`src/server/imports/`): el navegador sube los archivos de a uno (server action por archivo), cada uno con su estado; el resumen se calcula a partir de la extracción de cada documento.
- **Métricas personales** (`src/server/metrics/`, `src/features/metrics/`): tabla propia; Evolución las suma como indicadores `manual:TIPO` o superpuestas (glucemia) con otro trazo y en una tabla aparte.
- **Agenda** (`src/server/calendar/`): eventos del paciente (fecha exacta o sólo mes), próximos recordatorios y vencimientos de accesos.

## Familia, instituciones y portabilidad (Fase 10)

### Cuenta ≠ persona
- `User` es una **cuenta** (credenciales, roles, sesiones). `PatientProfile` es una **persona** con historia clínica. La persona titular de una cuenta tiene `userId`; una persona a cargo sin cuenta tiene `userId = null` y `createdByUserId`.
- Una cuenta administra a otras personas mediante `CaregiverLink` (muchos a muchos, con permisos). Nunca hay un `parentId` en la persona: un chico puede tener dos responsables y un adulto mayor, varios.
- `src/server/persons/access.ts` resuelve el acceso: `resolvePersonAccess(userId, patientId)` → titular (todas las capacidades) o vínculo `ACTIVE` (sus capacidades) o nada. También `accountPersons`, `personIsActive` (para enlaces y QR de una persona sin cuenta) y `notificationTargets` (a quién avisar sobre una persona).

### Persona activa y capacidades
- La sesión guarda `activePatientId`. `src/server/patient/context.ts` lo revalida en **cada request**: si el vínculo dejó de estar activo, vuelve al perfil propio y limpia el campo.
- Páginas: `requirePatient(cap)` (redirige con aviso si falta la capacidad). Acciones y rutas: `authorizePatient(cap, formData)` (devuelve `null`). Capacidades: `view`, `edit`, `share`, `manage` (cualquier permiso implica `view`). Matriz completa en SECURITY.md.
- **Protección entre pestañas**: `PersonFormGuard` (cliente, en el layout) estampa `__person` en todos los formularios; `withFormErrors` y `authorizePatient` comparan con la persona activa del servidor y rechazan si difiere. Además: selector «Estás viendo: …» siempre visible y banner violeta cuando la persona no es la propia.
- Médicos, enlaces, QR y asistente siguen recibiendo un `patientId` explícito y no conocen los vínculos familiares.

### Ciclo del vínculo
`PENDING` (declarado) → `VERIFIED` (administración revisó documentación, o la persona con cuenta lo consintió al invitar) → `ACTIVE` (el responsable aceptó) → `REVOKED`. `src/server/persons/links.ts` concentra las transiciones, sus reglas (nadie verifica lo propio, corresponsables no se expulsan) y la auditoría.

### Mayoría de edad (política documentada, sin automatismos)
Vitalia **no** transfiere el control al cumplir 18 años: la edad no prueba capacidad ni identidad. Procedimiento previsto (no implementado como flujo):
1. La persona crea su cuenta y verifica su identidad.
2. Administración vincula la cuenta a su `PatientProfile` existente (`userId`), sin copiar ni mover datos: **se preserva la historia completa y la auditoría**.
3. La persona pasa a ser titular y decide qué responsables conservan acceso y con qué permisos; los vínculos que no confirme se revocan (quedan en el historial).
4. Lo cargado antes por los responsables mantiene su procedencia (quién y cuándo). Los permisos previos a médicos se revisan con la persona.

### Instituciones, profesionales y procedencia
- `HealthcareOrganization`: catálogo global curado por administración (hospital, clínica, laboratorio, centro diagnóstico, consultorio, farmacia, otro). La `Institution` de cada paciente (texto que escribió) se vincula sólo ante una coincidencia exacta y única (`matchOrganization`).
- `HealthcareProfessional`: ficha estructurada (nombre, matrícula, jurisdicción, especialidad, institución, estado de verificación), sincronizada desde la verificación manual del médico. Los informes y registros de médicos guardan `professionalId`.
- `src/server/provenance/service.ts` responde quién, cuándo, de dónde, si se modificó, si fue automático y quién confirmó. Detalle en INTEROPERABILITY.md.

### Portabilidad y eliminación
- `POST /api/export` (`format=json|pdf|zip`). `src/server/privacy/export.ts` arma la exportación de una persona; `src/server/portability/zip.ts` es un escritor ZIP por streaming (deflate, CRC32, UTF-8) y `package.ts` define el contenido: `LEEME.txt`, `datos/vitalia.json`, `datos/metadatos.json` (hash de cada archivo), `datos/linea-de-tiempo.json`, `resumen/resumen.pdf`, `informes/*.txt`, `documentos/<fecha> <título>/<original>` y `fhir/bundle.json` (experimental).
- `src/server/privacy/deletion.ts`: solicitud con gracia, purga por categorías desde la cola (`privacy.purge-accounts`, cada hora). Decisiones en SECURITY.md §4.15.

### Conectores
`src/server/connectors/`: interfaz `HealthDataConnector`, un conector **simulado** y `ingestExternalBundle` (idempotencia, versiones, procedencia, todo pendiente de revisión). Ver INTEROPERABILITY.md.

## Autenticación y sesiones

- Contraseñas con **Argon2id** (parámetros OWASP) y re-hash automático.
- Sesión = token aleatorio de 256 bits en cookie `__Host-` (`HttpOnly`, `Secure`, `SameSite=Lax`); en la base sólo se guarda su SHA-256.
- Vencimiento **absoluto y por inactividad según el rol** (paciente 7 d / 24 h; médico y administrador 12 h / 2 h).
- Verificación de email obligatoria, bloqueo progresivo ante fuerza bruta y respuestas que no revelan qué cuentas existen.
- **MFA TOTP** con desafío firmado entre contraseña y código; obligatoria para los roles de `MFA_REQUIRED_ROLES`.

## Autorización

| Capa | Mecanismo |
| --- | --- |
| Rol | `requireRole` / `authorizeRole` (`src/server/auth/dal.ts`), que también exige MFA si el rol la requiere |
| Persona (paciente) | `requirePatient(cap)` / `authorizePatient(cap, formData)`: la persona activa sale de la sesión y se revalida contra el vínculo en cada request; todas las consultas filtran por ese `patientId` |
| Acceso médico | `getDoctorAccess` (`src/server/access/policy.ts`): grant activo, no revocado, no vencido, médico verificado. Permisos = recurso + clave + acción |
| Archivos | `findAccessibleFile` + enlace firmado (`src/server/files`) |
| Administración | Rol `ADMIN` con consultas de `select` explícito, sin datos clínicos |

## Auditoría

`audit()` (`src/server/audit/log.ts`) es la única forma de escribir eventos. Aplica una lista blanca de metadatos y anonimiza la IP. La base encadena cada evento con un hash y rechaza `UPDATE`, `DELETE` y `TRUNCATE`. "Actividad de mi cuenta" (`activity.ts`) traduce los eventos a frases para cada usuario, dentro de su alcance.

## Frontend

- **Server Components por defecto**; componentes cliente sólo donde hay interacción (formularios con `useActionState`, diálogos, navegación móvil, carga de archivos).
- **Formularios** sin JavaScript extra: server actions, errores por campo con `aria-invalid` y `aria-describedby`, y estados de envío con `useFormStatus`.
- **Diseño**: Tailwind 4 con tokens propios (`globals.css`), tipografía Geist, paleta neutra con un acento verde azulado y contraste AA verificado.
- **Responsive**: barra lateral en escritorio y barra inferior con "Más" en el celular. Los listados apilan la información en pantallas chicas.
- **Accesibilidad**: enlace "Saltar al contenido", foco visible, diálogos nativos (`<dialog>`) para confirmaciones, `aria-current` en la navegación, `prefers-reduced-motion`.

## Decisiones principales

| Decisión | Motivo |
| --- | --- |
| Monolito Next.js | Un equipo chico, un despliegue; Server Actions evitan una API REST paralela |
| Prisma 7 + PostgreSQL | Esquema declarativo y migraciones revisables; triggers SQL donde la inmutabilidad debe garantizarla la base |
| Auth propia (sin librería) | Requisitos específicos (sesiones revocables en base, roles múltiples, MFA, auditoría) con poco código y sin cajas negras |
| Código de vinculación del paciente | Más seguro que un buscador de pacientes o que invitar por email: no permite enumerar cuentas y requiere la intención del paciente |
| Política de acceso única sin caché | Revocación y vencimiento inmediatos, fáciles de testear |
| Archivos servidos por la app (no URLs prefirmadas) | Cada lectura pasa por la autorización y la auditoría |
| Auditoría sin claves foráneas | Sobrevive a bajas de usuarios y ninguna cascada la modifica |
| Cuenta y persona separadas + vínculos con capacidades | Familias reales (varios responsables, personas sin cuenta) sin duplicar historias ni compartir contraseñas |
| Verificación humana de vínculos | Declarar una relación no prueba nada; la app no asume parentesco ni tutela |
| Exportación con FHIR, sin servidor FHIR | Portabilidad real hoy, sin la superficie de ataque ni el costo de una API pública |

## Testing

- **Vitest**: tests unitarios (criptografía, validaciones, sanitización) y de integración contra una base PostgreSQL de tests (`TEST_DATABASE_URL`), que ejercitan los mismos servicios que usan páginas y endpoints.
- **Playwright** (scripts de verificación manual durante el desarrollo): recorridos completos en escritorio, tablet y celular, incluido el guion de [docs/DEMO.md](docs/DEMO.md).
