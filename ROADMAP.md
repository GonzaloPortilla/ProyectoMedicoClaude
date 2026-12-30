# Roadmap

## Implementado (fases 1 a 10) ✅

| Fase | Contenido |
| --- | --- |
| 1 | Autenticación, usuarios, roles (paciente / médico / administrador), perfiles, verificación manual de matrículas |
| 2 | Mi salud, estudios con archivos privados, historial cronológico, buscador, información de emergencia |
| 3 | Acceso de médicos con autorización explícita del paciente: código de vinculación, permisos granulares por recurso y acción, vencimiento, revocación, informes versionados |
| 4 | Seguridad, auditoría y privacidad: audit log inmutable y encadenado, "Actividad de mi cuenta", MFA TOTP, verificación de email, protección contra fuerza bruta, enlaces temporales, CSP, exportación de datos, modelo de amenazas |
| 5 | UX final, diseño, responsive, estados vacíos y de error, confirmaciones, accesibilidad, datos y guion de demostración, documentación |
| 6 | Procesamiento de estudios: extracción de texto (PDF y OCR local), propuesta de metadatos, extracción de resultados de laboratorio, revisión obligatoria, mediciones con procedencia, normalización de conceptos, sección Evolución, detección de duplicados |
| 7 | Buscador unificado en lenguaje natural, "Preguntale a tu historial" con fuentes y sin diagnósticos (local o con Claude, siempre dentro de los permisos), resumen para consulta (ver, imprimir, PDF, compartir), comparar estudios, información destacada |
| 9 | Utilidad entre consultas: medicación con estados (actual / finalizada / suspendida / histórica), origen y documento fuente; recordatorios (medicación, turnos, estudios, controles) que no sugieren tratamientos; centro de notificaciones y preferencias (internas, email opcional sin datos clínicos); importación masiva con fallas independientes e historial; cola de trabajos en PostgreSQL; métricas personales diferenciadas en Evolución; agenda y próximos controles |
| 10 | Familia e instituciones: cuenta separada de persona, personas a cargo con vínculos verificados (pendiente / verificado / activo / revocado), varios responsables con permisos, selector «Estás viendo» con protección contra cargas en el perfil equivocado; catálogo de instituciones y profesionales estructurados; procedencia global; «Descargar mi información» (JSON, PDF, ZIP con originales y FHIR experimental); eliminación de cuenta por categorías; conectores (sólo simulado); análisis FHIR / LOINC / SNOMED CT en INTEROPERABILITY.md |
| 8 | Compartir con profesionales externos sin cuenta (enlace temporal con token, PIN opcional con bloqueo, QR, revocación inmediata, auditoría), ficha de emergencia configurable y QR de emergencia opcional |

## Funcionalidades FUTURAS

> **Ninguna de estas funcionalidades está implementada.** Son la dirección propuesta.
> (El OCR, la extracción de valores de laboratorio y los gráficos de evolución pasaron a la Fase 6.)

### Inteligencia sobre la información
- **Búsqueda semántica** (embeddings) para preguntas formuladas con palabras que no figuran en los documentos; hoy la búsqueda usa términos, sinónimos y filtros.
- **Compartir un resumen con un médico autorizado** dentro de la app (hoy se comparte como texto o PDF).
- **Mediciones manuales visibles para el médico autorizado** (hoy son sólo del paciente: no son un recurso que se pueda compartir).
- **Extracción automática de medicación** desde recetas (el origen «Extraído de documento» ya existe; hoy el paciente la carga y la vincula a la receta).
- **LOINC / SNOMED CT validados**: los códigos LOINC del catálogo son candidatos **pendientes de validación**; falta revisión terminológica, licencia SNOMED, servidor de terminología y conversión entre unidades (mg/dL ↔ mmol/L).
- **Proveedor de OCR en la nube** como alternativa (implementando `DocumentExtractionService`), para documentos de baja calidad o manuscritos.
- **Verificación profesional de resultados**: los campos `verifiedById` / `verifiedAt` existen; falta el flujo para que un médico autorizado los valide.

### Interoperabilidad (Fase 10 dejó la base; nada de esto está conectado)
- **Integraciones reales con laboratorios** (recepción automática de resultados con convenio, identidad del paciente y consentimiento por fuente).
- **Hospitales y clínicas**: epicrisis, informes e imágenes.
- **FHIR real**: servidor FHIR R4 con SMART on FHIR, perfiles nacionales y validación oficial (hoy sólo exportación experimental).
- **Receta electrónica** conforme a la normativa vigente.
- **Prepagas y obras sociales**: credencial, autorizaciones y prestaciones.
- **Health Connect (Android), Apple Health y wearables**.
- **Validación automática de matrículas** contra registros oficiales (REFEPS); el estado `VERIFIED_REGISTRY` ya está reservado.
- **Acceso institucional** (un hospital accede con convenio y auditoría propia).
- **API para terceros** con OAuth2 y consentimiento granular.
- **Transferencia de titularidad por mayoría de edad** como flujo guiado (hoy es un procedimiento documentado).
- **Exportar vínculos familiares y enlaces compartidos como Consent FHIR**; AuditEvent FHIR.

### Experiencia
- **App móvil nativa** (iOS / Android) y **notificaciones push** (la preferencia ya se guarda; hoy no se envían).
- **Integración con instituciones** para importar medicación e indicaciones (el origen «Importado de institución» está preparado).
- **Recetas electrónicas**, conforme a la normativa vigente.

### Seguridad
- **MFA avanzado**: llaves de seguridad FIDO2, MFA obligatoria para médicos, verificación adicional para acciones críticas.
- **Passkeys (WebAuthn)**: ingreso sin contraseña.

## Deuda técnica y mejoras recomendadas antes de producción

- Proveedor de email real y plantillas HTML.
- Rate limiting distribuido (Redis) para varias instancias.
- Antivirus en la subida de archivos (hook listo en `src/server/files/scan.ts`).
- Envío del enlace compartido por email o WhatsApp desde la app (hoy se copia o se muestra el QR).
- Documentos opcionales en la ficha de emergencia (hoy nunca se incluyen).
- Cola de trabajos: con varias instancias, `JOBS_WORKER=off` en la web y uno o más `npm run jobs:work`; agregar monitoreo de trabajos fallidos (hoy quedan en la tabla `jobs` con su error técnico).
- Recordatorios en otras zonas horarias (hoy se calculan en hora de Argentina).
- Edición de datos ya cargados en Mi salud (hoy se agregan y eliminan).
- Modificar un acceso médico activo sin revocarlo.
- Validación de vínculos: hoy la documentación se revisa fuera de la app; falta un canal seguro para recibirla y plazos.
- Custodia de informes tras una baja: procedimiento formal de entrega y plazo legal de retención.
- ZIP64 para exportaciones de más de 4 GB (hoy el escritor ZIP no lo soporta).
- Suite end-to-end (Playwright) en CI, junto a los tests de integración existentes.
- Observabilidad: métricas, alertas sobre `LOGIN_FAILED` / `ACCESS_DENIED` y verificación diaria de la auditoría.
- Revisión legal: Ley 25.326 (Protección de Datos Personales) y Ley 26.529 (Derechos del Paciente).
