import "server-only";
import { medicationDetail } from "@/features/medications/format";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { audit, type AuditContext } from "@/server/audit/log";
import { decrypt, encrypt } from "@/server/crypto/keys";
import { hashToken, isTokenShape, newToken } from "@/server/sharing/tokens";
import { personIsActive } from "@/server/persons/access";

/**
 * QR DE EMERGENCIA (opcional, nunca automático).
 *
 * Cualquiera que tenga el QR ve SÓLO lo que el paciente eligió de su ficha de emergencia:
 * identidad (nombre y edad), grupo sanguíneo, alergias, medicación, condiciones activas,
 * contactos y notas. Nunca estudios, historial, informes ni documentos.
 * Desactivar o regenerar invalida el QR anterior de inmediato.
 */

export const emergencyUrl = (token: string) => `${env.APP_URL.replace(/\/$/, "")}/e/${token}`;

export async function getEmergencyQr(patientId: string) {
  const p = await db.emergencyProfile.findUnique({ where: { patientId }, select: { qrEnabled: true, qrTokenEnc: true, qrEnabledAt: true, qrVersion: true } });
  if (!p?.qrEnabled || !p.qrTokenEnc) return { enabled: false as const, url: null, enabledAt: null };
  return { enabled: true as const, url: emergencyUrl(decrypt("emergency-token", p.qrTokenEnc)), enabledAt: p.qrEnabledAt };
}

export type QrAction = "enable" | "disable" | "regenerate";

export async function changeEmergencyQr(patientId: string, userId: string, action: QrAction, ctx: AuditContext = {}) {
  const current = await db.emergencyProfile.findUnique({ where: { patientId }, select: { qrEnabled: true } });
  if (action === "regenerate" && !current?.qrEnabled) return false;
  if (action === "disable") {
    // Al desactivar se borra el token: un QR impreso deja de funcionar para siempre.
    await db.emergencyProfile.upsert({ where: { patientId }, create: { patientId }, update: { qrEnabled: false, qrTokenHash: null, qrTokenEnc: null, qrEnabledAt: null } });
  } else {
    const token = newToken();
    const data = { qrEnabled: true, qrTokenHash: hashToken(token), qrTokenEnc: encrypt("emergency-token", token), qrEnabledAt: new Date(), qrVersion: { increment: 1 } };
    await db.emergencyProfile.upsert({ where: { patientId }, create: { patientId, ...data, qrVersion: 1 }, update: data });
  }
  await audit({ action: "EMERGENCY_QR_CHANGED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "EMERGENCY_PROFILE", resourceId: patientId, metadata: { status: action } }, ctx);
  return true;
}

export type PublicEmergency = {
  identity: { name: string; age: number | null } | null;
  bloodType: string | null | undefined;
  allergies: { name: string; severity: string; reaction: string | null }[] | null;
  conditions: string[] | null;
  medications: { name: string; detail: string | null }[] | null;
  contacts: { name: string; relationship: string | null; phone: string }[] | null;
  notes: string | null;
};

/** Ficha pública de un QR. Devuelve null si el token no existe, fue regenerado o el QR está desactivado. */
export async function resolveEmergencyToken(token: unknown, ctx: AuditContext = {}, now: Date = new Date()): Promise<PublicEmergency | null> {
  if (!isTokenShape(token)) return null;
  const p = await db.emergencyProfile.findUnique({ where: { qrTokenHash: hashToken(token) } });
  if (!p || !p.qrEnabled) return null;
  const patient = await db.patientProfile.findUniqueOrThrow({
    where: { id: p.patientId },
    select: {
      dateOfBirth: true,
      firstName: true,
      lastName: true,
      healthProfile: { select: { bloodType: true } },
      allergies: p.showAllergies ? { orderBy: { severity: "desc" }, select: { name: true, severity: true, reaction: true } } : false,
      conditions: p.showConditions ? { where: { status: "ACTIVE" }, select: { name: true } } : false,
      // Sólo la medicación ACTUAL (lo finalizado o suspendido no es "medicación relevante" hoy).
      medications: p.showMedications ? { where: { status: "ACTIVE" }, select: { name: true, dosage: true, doseAmount: true, doseUnit: true, frequency: true, scheduleTimes: true } } : false,
      emergencyContacts: p.showEmergencyContacts ? { select: { name: true, relationship: true, phone: true } } : false,
    },
  });
  if (!(await personIsActive(p.patientId))) return null;
  let age: number | null = null;
  if (patient.dateOfBirth) {
    const d = patient.dateOfBirth;
    age = now.getUTCFullYear() - d.getUTCFullYear() - (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate()) ? 1 : 0);
  }
  await audit({ action: "EMERGENCY_PROFILE_VIEWED", actorType: "ANONYMOUS", subjectPatientId: p.patientId, resourceType: "EMERGENCY_PROFILE", resourceId: p.patientId }, ctx);
  return {
    identity: p.showIdentity ? { name: `${patient.firstName} ${patient.lastName}`, age } : null,
    bloodType: p.showBloodType ? (patient.healthProfile?.bloodType ?? null) : undefined,
    allergies: p.showAllergies ? (patient.allergies ?? []) : null,
    conditions: p.showConditions ? (patient.conditions ?? []).map((c) => c.name) : null,
    medications: p.showMedications ? (patient.medications ?? []).map((m) => ({ name: m.name, detail: medicationDetail(m) })) : null,
    contacts: p.showEmergencyContacts ? (patient.emergencyContacts ?? []) : null,
    notes: p.additionalNotes,
  };
}
