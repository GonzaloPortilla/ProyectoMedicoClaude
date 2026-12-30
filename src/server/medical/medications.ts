import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { MedicationStatus } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { upsertInstitution } from "@/server/medical/institutions";
import { disableMedicationReminders } from "@/server/reminders/service";

/**
 * MEDICACIÓN AVANZADA.
 *
 * - El paciente REGISTRA lo que le indicaron o lo que toma; la app nunca sugiere dosis,
 *   cambios, suspensiones ni nuevas tomas.
 * - La procedencia (`source`) la fija el servidor según quién cargó el dato: un paciente no
 *   puede marcar algo como "indicado por médico".
 * - Lo indicado por un médico no se reescribe: el paciente sólo puede registrar que lo
 *   finalizó o suspendió.
 * - Al dejar de ser "actual", sus recordatorios se apagan solos.
 */

export type MedicationInput = {
  name: string;
  activeIngredient: string | null;
  doseAmount: string | null; // decimal con punto
  doseUnit: string | null;
  frequency: string | null;
  scheduleTimes: string[];
  startedOn: Date | null;
  endedOn: Date | null;
  status: MedicationStatus;
  professionalName: string | null;
  institution: string | null;
  reason: string | null;
  sourceRecordId: string | null;
  notes: string | null;
};

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };

const todayUtc = () => {
  const n = new Date(Date.now() - 3 * 3600_000);
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
};

async function validate(patientId: string, input: MedicationInput): Promise<Result> {
  if (!input.name.trim()) return { ok: false, field: "name", error: "Escribí el nombre del medicamento." };
  if (input.startedOn && input.endedOn && input.endedOn < input.startedOn) return { ok: false, field: "endedOn", error: "La fecha de finalización no puede ser anterior al inicio." };
  if (input.status === "ACTIVE" && input.endedOn && input.endedOn < todayUtc()) return { ok: false, field: "endedOn", error: "Si el tratamiento ya terminó, marcalo como Finalizado o Suspendido." };
  if ((input.status === "COMPLETED" || input.status === "SUSPENDED") && input.startedOn && input.startedOn > todayUtc()) return { ok: false, field: "status", error: "Un tratamiento que todavía no empezó no puede estar finalizado." };
  if (input.sourceRecordId) {
    const rec = await db.medicalRecord.findFirst({ where: { id: input.sourceRecordId, patientId }, select: { id: true } });
    if (!rec) return { ok: false, field: "sourceRecordId", error: "Elegí un documento de tu historial." };
  }
  return { ok: true };
}

const data = (input: MedicationInput) => ({
  name: input.name.trim(),
  activeIngredient: input.activeIngredient,
  doseAmount: input.doseAmount ? new Prisma.Decimal(input.doseAmount) : null,
  doseUnit: input.doseAmount ? input.doseUnit : null,
  // Con dosis estructurada, el texto libre anterior deja de usarse; sin ella, se conserva.
  dosage: input.doseAmount ? null : undefined,
  frequency: input.frequency,
  scheduleTimes: [...new Set(input.scheduleTimes)].sort(),
  startedOn: input.startedOn,
  endedOn: input.endedOn,
  professionalName: input.professionalName,
  reason: input.reason,
  sourceRecordId: input.sourceRecordId,
  notes: input.notes,
});

export async function createMedication(patientId: string, userId: string, input: MedicationInput, ctx: AuditContext = {}): Promise<Result<{ id: string }>> {
  const v = await validate(patientId, input);
  if (!v.ok) return v;
  const med = await db.$transaction(async (tx) => {
    const inst = await upsertInstitution(tx, patientId, input.institution);
    return tx.medication.create({
      data: { patientId, createdById: userId, source: "PATIENT", status: input.status, statusChangedAt: input.status === "ACTIVE" ? null : new Date(), institutionId: inst?.id ?? null, ...data(input) },
      select: { id: true },
    });
  });
  await audit({ action: "HEALTH_ENTRY_CREATED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "HEALTH_ENTRY", resourceId: med.id, metadata: { kind: "medication", status: input.status } }, ctx);
  return { ok: true, id: med.id };
}

export async function updateMedication(patientId: string, userId: string, id: string, input: MedicationInput, ctx: AuditContext = {}): Promise<Result> {
  const existing = await db.medication.findFirst({ where: { id, patientId }, select: { source: true, status: true } });
  if (!existing) return { ok: false, error: "La medicación no existe." };
  if (existing.source !== "PATIENT") return { ok: false, error: "Esta medicación no la cargaste vos: sólo podés registrar si la finalizaste o suspendiste." };
  const v = await validate(patientId, input);
  if (!v.ok) return v;
  await db.$transaction(async (tx) => {
    const inst = await upsertInstitution(tx, patientId, input.institution);
    await tx.medication.update({
      where: { id },
      data: { ...data(input), status: input.status, statusChangedAt: input.status !== existing.status ? new Date() : undefined, institutionId: inst?.id ?? null },
    });
  });
  if (input.status !== "ACTIVE") await disableMedicationReminders(patientId, id);
  await audit({ action: "HEALTH_ENTRY_UPDATED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "HEALTH_ENTRY", resourceId: id, metadata: { kind: "medication", status: input.status } }, ctx);
  return { ok: true };
}

/** Registrar un cambio de estado (también para lo indicado por un médico). */
export async function changeMedicationStatus(
  patientId: string,
  userId: string,
  id: string,
  status: MedicationStatus,
  endedOn: Date | null,
  ctx: AuditContext = {},
): Promise<Result> {
  const med = await db.medication.findFirst({ where: { id, patientId }, select: { status: true, startedOn: true } });
  if (!med) return { ok: false, error: "La medicación no existe." };
  if (med.status === status) return { ok: true };
  const end = status === "COMPLETED" || status === "SUSPENDED" ? (endedOn ?? todayUtc()) : status === "ACTIVE" ? null : endedOn;
  if (end && med.startedOn && end < med.startedOn) return { ok: false, field: "endedOn", error: "La fecha no puede ser anterior al inicio del tratamiento." };
  if (end && end > todayUtc() && status !== "HISTORICAL") return { ok: false, field: "endedOn", error: "La fecha no puede ser futura." };
  await db.medication.update({ where: { id }, data: { status, endedOn: end, statusChangedAt: new Date() } });
  if (status !== "ACTIVE") await disableMedicationReminders(patientId, id);
  await audit({ action: "HEALTH_ENTRY_UPDATED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "HEALTH_ENTRY", resourceId: id, metadata: { kind: "medication", status } }, ctx);
  return { ok: true };
}

export async function deleteMedication(patientId: string, userId: string, id: string, ctx: AuditContext = {}): Promise<Result> {
  const med = await db.medication.findFirst({ where: { id, patientId }, select: { source: true } });
  if (!med) return { ok: false, error: "La medicación no existe." };
  if (med.source !== "PATIENT") return { ok: false, error: "No podés eliminar una medicación indicada por un profesional; podés marcarla como finalizada o suspendida." };
  await db.medication.delete({ where: { id } });
  await audit({ action: "HEALTH_ENTRY_DELETED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "HEALTH_ENTRY", resourceId: id, metadata: { kind: "medication" } }, ctx);
  return { ok: true };
}

const listInclude = {
  institution: { select: { name: true } },
  sourceRecord: { select: { id: true, title: true, occurredOn: true } },
  createdBy: { select: { firstName: true, lastName: true } },
  reminders: { select: { id: true, enabled: true, timeOfDay: true } },
} as const;

export async function listMedications(patientId: string) {
  return db.medication.findMany({ where: { patientId }, orderBy: [{ startedOn: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }], include: listInclude });
}

export async function getMedication(patientId: string, id: string) {
  return db.medication.findFirst({ where: { id, patientId }, include: listInclude });
}

export const activeMedicationsWhere = (patientId: string) => ({ patientId, status: "ACTIVE" as const });
