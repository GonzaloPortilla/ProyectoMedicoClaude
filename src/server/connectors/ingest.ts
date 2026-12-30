import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { normalizeText } from "@/lib/text";
import { upsertInstitution } from "@/server/medical/institutions";
import { loadConcepts } from "@/server/documents/concepts-store";
import { matchConcept, measurementKey } from "@/server/documents/analysis/concepts";
import type { ExternalBundle, ExternalItem } from "@/server/connectors/types";

/**
 * Ingesta de información externa (Fase 10). Idempotente y consciente de versiones:
 * - mismo ID externo y mismo contenido → no hace nada ("unchanged");
 * - nueva versión y nadie revisó los resultados → reemplaza los PENDIENTES ("updated");
 * - nueva versión pero el paciente ya confirmó algo → crea un registro NUEVO y conserva el
 *   anterior tal como fue revisado ("new_version").
 * Nunca confirma resultados: todo entra PENDIENTE de revisión del paciente.
 */

export type IngestOutcome = { externalId: string; status: "created" | "unchanged" | "updated" | "new_version"; recordId: string };

const hashItem = (i: ExternalItem) => createHash("sha256").update(JSON.stringify(i)).digest("hex");
const num = (v: string) => (/^-?\d+([.,]\d+)?$/.test(v.trim()) ? Number(v.trim().replace(",", ".")) : null);

export async function ingestExternalBundle(patientId: string, actorUserId: string, bundle: ExternalBundle, ctx: AuditContext = {}, now: Date = new Date()): Promise<IngestOutcome[]> {
  const [category, concepts] = await Promise.all([db.medicalCategory.findUniqueOrThrow({ where: { slug: "laboratorio" }, select: { id: true } }), loadConcepts()]);
  const conceptsFull = await db.measurementConcept.findMany({ where: { isActive: true }, select: { id: true, code: true, loincCode: true } });

  // Institución de origen en el catálogo global (fuente: conector).
  const orgNorm = normalizeText(bundle.organization.name);
  const org =
    (await db.healthcareOrganization.findFirst({ where: { normalizedName: orgNorm }, select: { id: true } })) ??
    (await db.healthcareOrganization.create({ data: { name: bundle.organization.name, normalizedName: orgNorm, type: bundle.organization.type, source: "CONNECTOR", externalIds: { [bundle.connectorId]: bundle.organization.externalId } }, select: { id: true } }));

  const out: IngestOutcome[] = [];
  for (const item of bundle.items) {
    const contentHash = hashItem(item);
    // La versión más reciente que ya tenemos de ese ID externo (cada versión tiene su propia fila).
    const ref = await db.externalReference.findFirst({ where: { connectorId: bundle.connectorId, entityType: "MEDICAL_RECORD", externalId: item.externalId }, orderBy: { importedAt: "desc" } });
    if (ref && ref.patientId !== patientId) throw new Error("La referencia externa pertenece a otra persona.");
    if (ref && ref.contentHash === contentHash) {
      await db.externalReference.update({ where: { id: ref.id }, data: { lastSeenAt: now } });
      out.push({ externalId: item.externalId, status: "unchanged", recordId: ref.entityId });
      continue;
    }

    const measurementsFor = (recordId: string, institutionId: string | null) =>
      item.results.map((r) => {
        const concept = (r.loinc ? conceptsFull.find((c) => c.loincCode === r.loinc) : null) ?? matchConcept(r.name, concepts);
        return {
          patientId,
          recordId,
          conceptId: concept?.id ?? null,
          originalName: r.name.slice(0, 120), // el nombre ORIGINAL del laboratorio se conserva siempre
          normalizedKey: measurementKey(r.name, concept?.code),
          valueText: r.value.slice(0, 40),
          valueNumeric: num(r.value),
          unit: r.unit ?? null,
          refLow: r.refLow ?? null,
          refHigh: r.refHigh ?? null,
          refText: r.refText ?? null,
          measuredOn: new Date(`${item.occurredOn}T00:00:00.000Z`),
          institutionId,
          extractionMethod: "STRUCTURED_IMPORT" as const,
          source: "INSTITUTION" as const,
          detected: { connectorId: bundle.connectorId, externalId: item.externalId, version: item.version, loinc: r.loinc ?? null },
        };
      });

    const confirmedBefore = ref ? await db.medicalMeasurement.count({ where: { recordId: ref.entityId, reviewStatus: "CONFIRMED" } }) : 0;
    const result = await db.$transaction(async (tx) => {
      const institution = await upsertInstitution(tx, patientId, bundle.organization.name);
      const professionalName = item.professional ? `${item.professional.name}${item.professional.licenseNumber ? ` (${item.professional.licenseNumber})` : ""}` : null;
      if (ref && confirmedBefore === 0) {
        // Nueva versión sin revisar: se actualiza el mismo registro.
        await tx.medicalMeasurement.deleteMany({ where: { recordId: ref.entityId, reviewStatus: "PENDING" } });
        await tx.medicalRecord.update({ where: { id: ref.entityId }, data: { title: item.title, occurredOn: new Date(`${item.occurredOn}T00:00:00.000Z`), professionalName } });
        await tx.medicalMeasurement.createMany({ data: measurementsFor(ref.entityId, institution?.id ?? null) });
        await tx.externalReference.update({ where: { id: ref.id }, data: { externalVersion: item.version, contentHash, lastSeenAt: now, updatedFromSourceAt: now } });
        return { status: "updated" as const, recordId: ref.entityId };
      }
      const record = await tx.medicalRecord.create({
        data: {
          patientId,
          title: ref ? `${item.title} (versión ${item.version})` : item.title,
          occurredOn: new Date(`${item.occurredOn}T00:00:00.000Z`),
          categoryId: category.id,
          institutionId: institution?.id ?? null,
          professionalName,
          source: "INSTITUTION",
          createdById: actorUserId,
          description: `Importado de ${bundle.organization.name} (ID externo ${item.externalId}, versión ${item.version}).`,
          searchText: normalizeText(`${item.title} ${bundle.organization.name} laboratorio`),
        },
        select: { id: true },
      });
      await tx.medicalMeasurement.createMany({ data: measurementsFor(record.id, institution?.id ?? null) });
      // Versión nueva (o primera importación): fila propia. La anterior queda con su registro revisado.
      await tx.externalReference.create({
        data: { patientId, connectorId: bundle.connectorId, organizationId: org.id, entityType: "MEDICAL_RECORD", entityId: record.id, externalId: item.externalId, externalVersion: item.version, sourceRecordId: record.id, contentHash, importedAt: now, lastSeenAt: now, ...(ref ? { updatedFromSourceAt: now } : {}) },
      });
      return { status: ref ? ("new_version" as const) : ("created" as const), recordId: record.id };
    });
    out.push({ externalId: item.externalId, ...result });
    await audit({ action: "EXTERNAL_DATA_IMPORTED", actorType: "PATIENT", actorUserId, subjectPatientId: patientId, resourceType: "MEDICAL_RECORD", resourceId: result.recordId, metadata: { connectorId: bundle.connectorId, status: result.status, resultCount: item.results.length, toVersion: item.version } }, ctx);
  }
  return out;
}
