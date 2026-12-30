# Interoperabilidad

> **Estado: análisis + base técnica, NO integración real.** Vitalia no expone un servidor FHIR,
> no está conectada a ningún laboratorio, hospital ni registro, y ningún código del catálogo fue
> validado por un terminólogo. Lo que existe hoy es: un modelo de datos preparado para mapear,
> una **exportación FHIR R4 experimental** (`fhir/bundle.json` dentro del ZIP de "Descargar mi
> información"), una capa de conectores con un **conector simulado** y procedencia en cada dato.

## 1. Principios

1. **Tus datos son tuyos.** Todo lo que la persona cargó o recibió se puede descargar en formatos
   abiertos (JSON, PDF, ZIP con originales, FHIR). No hay formato propietario ni lock-in.
2. **Nunca se pierde el dato original.** Los códigos (LOINC, SNOMED CT) se **agregan** al lado del
   nombre y la unidad tal como venían en el documento (`originalName`, `originalUnit`,
   `originalValue`). Una codificación errónea nunca reemplaza la fuente.
3. **No se adivina.** Un código se asigna desde un catálogo curado (`measurement_concepts`), no por
   similitud de texto. Si no hay equivalencia segura, el dato queda sin código.
4. **Procedencia siempre.** Todo dato importado o extraído conserva de dónde vino, cuándo, con qué
   método y quién lo confirmó (§6).
5. **Servidor FHIR, no.** Se exporta un Bundle `collection` para portabilidad. Exponer una API FHIR
   (búsquedas, `_history`, SMART on FHIR, OAuth2 para terceros) es trabajo futuro (ROADMAP).

## 2. Mapeo a FHIR R4

Implementado en `src/server/portability/fhir.ts` (`toFhirBundle`). Cada recurso lleva
`meta.tag` con su **origen** en Vitalia (`PATIENT`, `DOCTOR`, `INSTITUTION`, `IMPORT`, …) y el
Bundle va marcado `experimental`. Los ids son opacos y sólo válidos dentro del Bundle.

| Recurso FHIR | Origen en Vitalia | Estado | Notas y brechas |
| --- | --- | --- | --- |
| **Patient** | `PatientProfile` (persona, no cuenta) | Exportado | Nombre, sexo y fecha de nacimiento. **Sin DNI, domicilio ni email** (minimización; están en `datos/vitalia.json`). Falta: `identifier` nacional cuando se valide y `contact` para responsables (hoy no se exporta: privacidad de terceros). |
| **Practitioner** | `HealthcareProfessional` (catálogo) | Exportado | Nombre y matrícula como `identifier` (sistema por jurisdicción). El estado de verificación (`VERIFIED_MANUAL`, `UNVERIFIED`) está en `datos/vitalia.json`, no en el recurso (falta definir la extensión). Sin validación contra REFEPS/SISA (futuro). |
| **Organization** | `HealthcareOrganization` (catálogo curado) | Exportado | Tipo (hospital, clínica, laboratorio, centro diagnóstico, consultorio, farmacia, otro). Las instituciones escritas a mano sin vínculo al catálogo se exportan sólo como texto en el recurso que las usa. Falta CUIT como `identifier` validado. |
| **Observation** | `MedicalMeasurement` (laboratorio) | Exportado | `code.text` = **nombre original**; `code.coding` LOINC sólo si el concepto del catálogo lo tiene (§3). `valueQuantity` con unidad original; rango de referencia original. Sólo mediciones **confirmadas** por la persona; las pendientes no se exportan como resultado. Las métricas manuales (`PersonalMetric`) se exportan aparte en JSON, **no** como Observation de laboratorio (decisión: no mezclarlas). |
| **DiagnosticReport** | `MedicalRecord` con resultados / `MedicalReport` | Exportado | Agrupa las Observation del estudio. Los informes de profesionales llevan `performer` → Practitioner, el texto en `conclusion` y `status = amended` si fueron corregidos. El binario no se incrusta: el original está en el ZIP y en el DocumentReference. |
| **DocumentReference** | `MedicalFile` | Exportado | Título, tipo MIME, tamaño, **SHA-256** y la ruta del archivo dentro del ZIP (`content.attachment.url` relativa). No se incrusta el binario. |
| **Medication** | — | Embebido | No se modela un catálogo de medicamentos: se usa `medicationCodeableConcept` dentro de MedicationStatement con el nombre y el principio activo como texto. Codificar con SNOMED CT AR / el vademécum nacional es futuro. |
| **MedicationStatement** | `Medication` | Exportado | Estados de Vitalia → `status` FHIR (ACTIVE→active, SUSPENDED→on-hold, FINISHED e HISTORICAL→completed). Dosis y frecuencia como `dosage.text` (no se estructura `timing`: evita interpretar indicaciones). Motivo en `reasonCode.text`. |
| **Condition** | `Condition` | Exportado | `clinicalStatus` active / resolved; `code` con SNOMED CT **sólo si** la persona o un profesional cargó el código (p. ej. el asma del demo, 427679007). |
| **AllergyIntolerance** | `Allergy` | Exportado | Severidad → `reaction.severity`; reacción como texto. Sin codificar sustancias (futuro: SNOMED CT). |
| **Encounter** | `HealthEvent` de tipo turno ya pasado (agenda) | Exportado (mínimo) | Fecha, institución (`serviceProvider`) y título; clase ambulatoria. Vitalia no gestiona admisiones: el Encounter es retrospectivo y declarativo. |
| **Consent** | `AccessGrant` (acceso médico) | Exportado | `scope = patient-privacy`; estado (`active` / `inactive`); `provision.period` con inicio y vencimiento y el profesional como actor. Falta detallar los recursos autorizados como `provision.data`/`class`. Los enlaces compartidos sin cuenta y los vínculos familiares **no** se exportan como Consent todavía. |
| **Provenance** | Procedencia de cada registro | Exportado | `target` → recursos del registro (DocumentReference, Observation, DiagnosticReport), `recorded`, `agent` con el origen (paciente, médico, institución) y quién lo cargó, y `activity` cuando hubo extracción automática revisada por la persona. El detalle por medición (método, confianza, quién confirmó) está en `datos/vitalia.json`. |
| **AuditEvent** | `AuditEvent` (log inmutable) | **No exportado** | Decisión: la auditoría se entrega en `datos/vitalia.json` (actividad visible para la persona) pero no como AuditEvent FHIR: contiene acciones de terceros (médicos) y el mapeo a la codificación DICOM/IHE de `AuditEvent.type/subtype` requiere un análisis propio. El modelo ya tiene actor, tipo, acción, resultado, recurso, IP anonimizada y fecha: es mapeable. |

### Ejemplo de Observation exportada

```json
{
  "resourceType": "Observation",
  "status": "final",
  "category": [{ "coding": [{ "system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": "laboratory" }] }],
  "code": { "text": "Glucemia en ayunas", "coding": [{ "system": "http://loinc.org", "code": "2345-7", "display": "Glucosa" }] },
  "valueQuantity": { "value": 92, "unit": "mg/dL" },
  "referenceRange": [{ "text": "70 - 100 mg/dL" }]
}
```

## 3. LOINC

- **Dónde**: `measurement_concepts.loincCode` (catálogo propio de ~30 conceptos de laboratorio).
- **Qué se hizo**: la migración `20261230100100_loinc_candidates` carga **códigos candidatos** para
  los conceptos del catálogo, marcados en la descripción como **PENDIENTE DE VALIDACIÓN**. Sólo
  completa los vacíos; nunca sobrescribe.
- **Qué NO se hizo**: no se copió LOINC, no se mapea texto libre a LOINC, no se valida contra el
  servicio oficial. LOINC distingue muestra, método y escala (p. ej. glucosa en suero vs. sangre
  capilar), y un laboratorio puede informar lo mismo con otro código. Un terminólogo debe revisar
  cada par antes de usarlos para interoperar (licencia LOINC: gratuita, con atribución).
- **Siempre se conservan** el nombre, el valor y la unidad originales. El código es un agregado.
- **Conversión de unidades** (mg/dL ↔ mmol/L): no implementada. Se exporta la unidad original.

| Concepto | Candidato | Concepto | Candidato |
| --- | --- | --- | --- |
| Glucosa | 2345-7 | Hemoglobina | 718-7 |
| HbA1c | 4548-4 | Hematocrito | 4544-3 |
| Colesterol total | 2093-3 | Glóbulos blancos | 6690-2 |
| HDL | 2085-9 | Plaquetas | 777-3 |
| LDL | 13457-7 | TSH | 3016-3 |
| Triglicéridos | 2571-8 | Creatinina | 2160-0 |
| (resto en la migración) | | | |

## 4. SNOMED CT (análisis conceptual)

- Argentina es miembro de SNOMED International (extensión nacional mantenida por el Ministerio de
  Salud). El uso requiere licencia nacional / afiliación; **no se copia ni se incluye ningún
  extracto** de la terminología en el repositorio.
- **Dónde encajaría**: `Condition.code`, `AllergyIntolerance.code` (sustancia), procedimientos,
  hallazgos de informes y `Medication` (producto medicinal, con la extensión AR).
- **Hoy**: `Condition` y algunos modelos admiten `codeSystem` + `code` + `display` cargados por un
  profesional o importados. Vitalia **no propone** códigos SNOMED automáticamente.
- **Futuro**: consumir un servidor de terminología (FHIR `$lookup` / `$validate-code` / ECL) con la
  licencia correspondiente, en lugar de mantener una copia local.

## 5. Conectores (`HealthDataConnector`)

```
src/server/connectors/
  types.ts     → HealthDataConnector { id, displayName, kind, fetch(patientRef) → ExternalBundle }
  mock-lab.ts  → "Laboratorio Demo Central" (SIMULADO, datos ficticios)
  ingest.ts    → ingestExternalBundle(): validación, idempotencia, versiones, procedencia, auditoría
```

- **Sólo existe el conector simulado.** En producción está apagado salvo
  `CONNECTORS_MOCK_ENABLED=true` (pensado para demos). No hay ninguna conexión externa real.
- **Ingesta** (`ingestExternalBundle`):
  - Crea o reutiliza la `HealthcareOrganization` de origen (fuente `CONNECTOR`) y el registro con
    `source = INSTITUTION`.
  - Guarda una `ExternalReference` **por versión**: conector, organización, tipo de entidad, **ID
    externo**, **versión externa**, hash del contenido, **fecha de importación**, registro fuente.
  - **Idempotente**: mismo ID + misma versión + mismo contenido → `unchanged` (no duplica).
  - **Versiones**: si llega una versión nueva y nada fue revisado → `updated` (se reemplazan sólo
    los resultados pendientes). Si la persona ya confirmó algo → `new_version`: registro nuevo y lo
    revisado queda intacto.
  - Un ID externo que pertenece a otra persona se rechaza (no se reasigna en silencio).
  - Los resultados llegan **PENDIENTES** con método `STRUCTURED_IMPORT`: la persona los revisa
    como cualquier extracción. Nada se confirma solo.
  - Se audita `EXTERNAL_DATA_IMPORTED` (conector, cantidad; nunca valores).
- **Para un conector real** faltan: contrato y convenio con la institución, autenticación
  (mTLS/OAuth2), identificación inequívoca de la persona (match de identidad), consentimiento
  explícito por fuente, manejo de reintentos/notificaciones (webhooks), y mapeo validado de
  códigos de la institución.

## 6. Procedencia global

`src/server/provenance/service.ts` → tarjeta "Procedencia" en cada estudio.

| Pregunta | Fuente del dato |
| --- | --- |
| ¿Quién lo creó? | `MedicalRecord.createdById` + `source` (paciente, responsable, médico, institución, importación) |
| ¿Cuándo? | `createdAt` y auditoría `RECORD_CREATED` |
| ¿De dónde vino? | `institution` → `HealthcareOrganization` (catálogo) y/o texto original; `professional` → `HealthcareProfessional`; `ExternalReference` (conector, ID, versión) |
| ¿Se modificó? | Auditoría (`RECORD_UPDATED`, `MEASUREMENTS_REVIEWED`), versión de informes, mediciones corregidas (`originalValue` ≠ valor) |
| ¿Fue extraído automáticamente? | `MedicalMeasurement.extractionMethod` (`TEXT_LAYER`, `OCR`, `STRUCTURED_IMPORT`, `MANUAL`) + confianza |
| ¿Quién lo confirmó? | `confirmedById` / `confirmedAt` por medición; `reviewedAt` del registro |

La exportación FHIR traduce esto a recursos `Provenance`.

## 7. Importación externa (requisitos cubiertos)

| Requisito | Dónde |
| --- | --- |
| Institución de origen | `ExternalReference.organizationId` + `MedicalRecord.institution.organizationId` |
| ID externo | `ExternalReference.externalId` (único por conector + tipo + versión) |
| Fecha de importación | `ExternalReference.importedAt` / `lastSeenAt` / `updatedFromSourceAt` |
| Versión | `ExternalReference.externalVersion` + `contentHash` |
| Documento fuente | `ExternalReference.sourceRecordId` |
| Procedencia | §6 y recurso `Provenance` en la exportación |

## 8. Lo que falta antes de interoperar de verdad

1. Validación terminológica (LOINC y SNOMED CT) por personal calificado y licencia SNOMED.
2. Perfiles nacionales: guía de implementación FHIR de Argentina (Patient AR, identificadores
   federados), y validación del Bundle con el validador oficial de HL7.
3. Identidad federada del paciente y de profesionales (REFEPS) e instituciones (REFES).
4. Consentimiento por fuente de datos y revocación de conectores.
5. Servidor FHIR con autorización SMART on FHIR, si se quiere que terceros consuman datos.
6. Pruebas con un laboratorio piloto, bajo convenio y en un entorno de pruebas.
