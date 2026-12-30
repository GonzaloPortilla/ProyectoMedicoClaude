import "server-only";
import type { DataSource } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { ORGANIZATION_TYPE_LABELS } from "@/server/catalog/organizations";
import { PROFESSIONAL_STATUS_LABELS } from "@/server/catalog/professionals";

/**
 * PROCEDENCIA (Fase 10).
 *
 * Para cada dato clínico importante responde: quién lo creó, cuándo, de dónde vino, si fue
 * modificado, si fue extraído automáticamente y quién lo confirmó. Combina los campos de la
 * entidad, la auditoría (cadena de hash) y las referencias externas de conectores.
 *
 * Siempre se consulta con el patientId de la persona activa: nunca devuelve datos de otra.
 * Es la base del recurso FHIR `Provenance` (ver INTEROPERABILITY.md).
 */

export const SOURCE_LABELS: Record<DataSource, string> = {
  PATIENT: "Cargado por el paciente (o su responsable)",
  DOCTOR: "Creado por un profesional autorizado",
  SYSTEM: "Generado por Vitalia",
  DOCUMENT: "Extraído de un documento",
  INSTITUTION: "Importado desde una institución",
};

export type ProvenanceEvent = { at: Date; label: string; actor: string | null };
export type Provenance = {
  source: DataSource;
  sourceLabel: string;
  createdAt: Date;
  createdBy: string | null;
  institution: { name: string; catalog: string | null } | null;
  professional: { text: string | null; structured: string | null; status: string | null } | null;
  modified: { count: number; lastAt: Date | null };
  extraction: { automatic: boolean; method: string | null; status: string | null; pending: number; confirmed: number; edited: number; confirmedBy: string[] } | null;
  external: { connectorId: string; externalId: string; version: string | null; importedAt: Date; organization: string | null }[];
  events: ProvenanceEvent[];
};

const ACTION_LABELS: Partial<Record<string, string>> = {
  RECORD_CREATED: "Registro creado",
  REPORT_CREATED: "Informe firmado por el profesional",
  REPORT_CORRECTED: "Informe corregido (nueva versión)",
  DOCUMENT_PROCESSED: "Documento procesado automáticamente",
  DOCUMENT_REVIEWED: "Datos del documento revisados",
  MEASUREMENTS_REVIEWED: "Resultados revisados",
  HEALTH_ENTRY_UPDATED: "Datos modificados",
  EXTERNAL_DATA_IMPORTED: "Importado desde un sistema externo",
  IMPORT_STARTED: "Importación masiva",
};

const nameOf = (u: { firstName: string; lastName: string; doctorProfile?: { id: string } | null } | null | undefined) =>
  u ? `${u.doctorProfile ? "Dr/a. " : ""}${u.firstName} ${u.lastName}` : null;

/** Procedencia de un registro (estudio, documento o informe) de la persona `patientId`. */
export async function getRecordProvenance(patientId: string, recordId: string): Promise<Provenance | null> {
  const r = await db.medicalRecord.findFirst({
    where: { id: recordId, patientId },
    select: {
      source: true,
      createdAt: true,
      updatedAt: true,
      professionalName: true,
      createdBy: { select: { firstName: true, lastName: true, doctorProfile: { select: { id: true } } } },
      institution: { select: { name: true, organization: { select: { name: true, type: true } } } },
      professional: { select: { firstName: true, lastName: true, licenseNumber: true, jurisdiction: true, specialty: true, verificationStatus: true } },
      extractions: { select: { method: true, status: true }, take: 1, orderBy: { createdAt: "desc" } },
      measurements: { select: { reviewStatus: true, editedAt: true, extractionMethod: true, confirmedBy: { select: { firstName: true, lastName: true } } } },
    },
  });
  if (!r) return null;
  const [events, refs] = await Promise.all([
    db.auditEvent.findMany({
      where: { subjectPatientId: patientId, resourceId: recordId, outcome: "SUCCESS", action: { in: Object.keys(ACTION_LABELS) as never } },
      orderBy: { seq: "asc" },
      take: 50,
      select: { createdAt: true, action: true, actorUserId: true },
    }),
    db.externalReference.findMany({
      where: { patientId, OR: [{ entityType: "MEDICAL_RECORD", entityId: recordId }, { sourceRecordId: recordId }] },
      select: { connectorId: true, externalId: true, externalVersion: true, importedAt: true, organization: { select: { name: true } } },
      take: 20,
    }),
  ]);
  const actorIds = [...new Set(events.map((e) => e.actorUserId).filter((x): x is string => !!x))];
  const actors = actorIds.length ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, firstName: true, lastName: true, doctorProfile: { select: { id: true } } } }) : [];

  const ex = r.extractions[0];
  const auto = r.measurements.filter((m) => m.extractionMethod !== "MANUAL");
  const modifications = events.filter((e) => e.action === "REPORT_CORRECTED" || e.action === "HEALTH_ENTRY_UPDATED" || e.action === "DOCUMENT_REVIEWED").length;
  const p = r.professional;
  return {
    source: r.source,
    sourceLabel: SOURCE_LABELS[r.source],
    createdAt: r.createdAt,
    createdBy: nameOf(r.createdBy),
    institution: r.institution ? { name: r.institution.name, catalog: r.institution.organization ? `${r.institution.organization.name} (${ORGANIZATION_TYPE_LABELS[r.institution.organization.type]})` : null } : null,
    professional:
      r.professionalName || p
        ? {
            text: r.professionalName,
            structured: p ? `${p.firstName} ${p.lastName}${p.specialty ? ` · ${p.specialty}` : ""}${p.licenseNumber ? ` · Matrícula ${p.licenseNumber}${p.jurisdiction ? ` (${p.jurisdiction})` : ""}` : ""}` : null,
            status: p ? PROFESSIONAL_STATUS_LABELS[p.verificationStatus] : null,
          }
        : null,
    modified: { count: modifications, lastAt: modifications ? (events.filter((e) => e.action === "REPORT_CORRECTED" || e.action === "HEALTH_ENTRY_UPDATED" || e.action === "DOCUMENT_REVIEWED").at(-1)?.createdAt ?? r.updatedAt) : null },
    extraction:
      ex || auto.length
        ? {
            automatic: true,
            method: ex?.method ?? null,
            status: ex?.status ?? null,
            pending: auto.filter((m) => m.reviewStatus === "PENDING").length,
            confirmed: auto.filter((m) => m.reviewStatus === "CONFIRMED").length,
            edited: auto.filter((m) => m.editedAt).length,
            confirmedBy: [...new Set(auto.map((m) => (m.confirmedBy ? `${m.confirmedBy.firstName} ${m.confirmedBy.lastName}` : null)).filter((x): x is string => !!x))],
          }
        : null,
    external: refs.map((x) => ({ connectorId: x.connectorId, externalId: x.externalId, version: x.externalVersion, importedAt: x.importedAt, organization: x.organization?.name ?? null })),
    events: events.map((e) => ({ at: e.createdAt, label: ACTION_LABELS[e.action] ?? e.action, actor: nameOf(actors.find((a) => a.id === e.actorUserId)) })),
  };
}
