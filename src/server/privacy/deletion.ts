import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { getStorage } from "@/server/storage";

/**
 * ELIMINACIÓN DE CUENTA (Fase 10). Decisiones (detalladas en SECURITY.md §4.15):
 *
 * 1. Solicitud → 30 días de gracia. La cuenta sigue activa y se puede cancelar. Al pedirla se
 *    cortan de inmediato los accesos de TERCEROS a la persona propia (médicos, enlaces, QR).
 * 2. Se bloquea si la cuenta es la ÚNICA responsable activa de una persona a cargo sin cuenta
 *    propia: primero hay que sumar otro responsable (nadie queda sin quien administre su salud).
 * 3. Purga (job periódico) por CATEGORÍAS, no borrado indiscriminado:
 *    - Información declarada por el paciente → se ELIMINA (alergias, medicación, métricas,
 *      agenda, recordatorios, estudios subidos por el paciente y sus archivos, etc.).
 *    - Informes firmados por profesionales (y su registro y adjuntos) → se CONSERVAN en
 *      custodia ("legal hold"): son documentación del profesional (Ley 26.529, art. 18:
 *      conservación de la historia clínica). Nadie los ve en la app; sólo por pedido formal.
 *      Mientras existan, la persona conserva la identificación mínima, sellada.
 *    - Auditoría → se CONSERVA (cadena de hash inalterable). No contiene datos clínicos.
 *    - Cuenta → se ANONIMIZA (email, nombre, contraseña, MFA, sesiones). Queda DELETED.
 * 4. Nada se borra en el momento de la solicitud.
 */

export const DELETION_GRACE_DAYS = 30;
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };

/** Personas a cargo (sin cuenta) que quedarían sin ningún responsable con permiso de gestionar. */
export async function soleResponsibleOf(userId: string): Promise<{ patientId: string; name: string }[]> {
  const mine = await db.caregiverLink.findMany({
    where: { accountUserId: userId, status: "ACTIVE", canManage: true, patient: { userId: null, deletedAt: null } },
    select: { patientId: true, patient: { select: { firstName: true, lastName: true, caregiverLinks: { where: { status: "ACTIVE", canManage: true, accountUserId: { not: userId } }, select: { id: true } } } } },
  });
  return mine.filter((l) => l.patient.caregiverLinks.length === 0).map((l) => ({ patientId: l.patientId, name: `${l.patient.firstName} ${l.patient.lastName}` }));
}

export async function requestAccountDeletion(userId: string, password: string, ctx: AuditContext = {}, now: Date = new Date()): Promise<Result<{ scheduledFor: Date }>> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true, status: true, deletionRequestedAt: true, roles: { select: { role: true } }, patientProfile: { select: { id: true } } } });
  if (!user || user.status !== "ACTIVE") return { ok: false, error: "La cuenta no está activa." };
  if (user.roles.some((r) => r.role === "ADMIN")) return { ok: false, error: "Una cuenta de administración se da de baja desde el procedimiento interno, no desde acá." };
  if (!(await verifyPassword(user.passwordHash, password))) return { ok: false, field: "password", error: "La contraseña no es correcta." };
  const orphans = await soleResponsibleOf(userId);
  if (orphans.length) return { ok: false, error: `Sos la única persona que administra a ${orphans.map((o) => o.name).join(", ")}. Sumá otro responsable antes de eliminar tu cuenta.` };
  if (user.deletionRequestedAt) return { ok: false, error: "Ya pediste eliminar tu cuenta." };

  const scheduledFor = new Date(now.getTime() + DELETION_GRACE_DAYS * 86_400_000);
  const pid = user.patientProfile?.id;
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { deletionRequestedAt: now, deletionScheduledFor: scheduledFor } });
    if (pid) {
      // Se corta YA cualquier acceso de terceros a la persona propia.
      await tx.accessGrant.updateMany({ where: { patientId: pid, status: "ACTIVE" }, data: { status: "REVOKED", revokedAt: now } });
      await tx.accessRequest.updateMany({ where: { patientId: pid, status: "PENDING" }, data: { status: "CANCELLED", respondedAt: now } });
      await tx.shareLink.updateMany({ where: { patientId: pid, revokedAt: null }, data: { revokedAt: now, revokedReason: "account_deletion" } });
      await tx.emergencyProfile.updateMany({ where: { patientId: pid }, data: { qrEnabled: false, qrTokenHash: null, qrTokenEnc: null } });
      await tx.caregiverLink.updateMany({ where: { patientId: pid, status: { in: ["PENDING", "VERIFIED", "ACTIVE"] } }, data: { status: "REVOKED", revokedAt: now, revokedById: userId, revokeReason: "account_deletion" } });
    }
  });
  await audit({ action: "ACCOUNT_DELETION_REQUESTED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: pid ?? null, resourceType: "USER", resourceId: userId, metadata: { scheduledFor: scheduledFor.toISOString() } }, ctx);
  return { ok: true, scheduledFor };
}

/** Cancela la solicitud. Los accesos cortados NO se restauran (hay que volver a otorgarlos). */
export async function cancelAccountDeletion(userId: string, ctx: AuditContext = {}): Promise<Result> {
  const r = await db.user.updateMany({ where: { id: userId, status: "ACTIVE", deletionRequestedAt: { not: null }, deletedAt: null }, data: { deletionRequestedAt: null, deletionScheduledFor: null } });
  if (!r.count) return { ok: false, error: "No hay una solicitud de eliminación pendiente." };
  await audit({ action: "ACCOUNT_DELETION_CANCELLED", actorType: "PATIENT", actorUserId: userId, resourceType: "USER", resourceId: userId }, ctx);
  return { ok: true };
}

export type PurgeReport = { userId: string; deleted: Record<string, number>; retainedReports: number; postponed?: string };

/** Ejecuta la purga de UNA cuenta vencida. Idempotente. */
export async function purgeAccount(userId: string, now: Date = new Date()): Promise<PurgeReport | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, deletionScheduledFor: true, deletedAt: true, patientProfile: { select: { id: true } } } });
  if (!user || user.deletedAt || !user.deletionScheduledFor || user.deletionScheduledFor > now) return null;
  // Si mientras tanto quedó como único responsable de alguien, se posterga (no se deja a nadie sin responsable).
  if ((await soleResponsibleOf(userId)).length) {
    await db.user.update({ where: { id: userId }, data: { deletionScheduledFor: new Date(now.getTime() + 86_400_000) } });
    await audit({ action: "ACCOUNT_DELETED", outcome: "FAILURE", actorType: "SYSTEM", resourceType: "USER", resourceId: userId, metadata: { reason: "sole_responsible" } });
    return { userId, deleted: {}, retainedReports: 0, postponed: "sole_responsible" };
  }
  const pid = user.patientProfile?.id ?? null;
  const deleted: Record<string, number> = {};
  const storageKeys: string[] = [];
  let retainedReports = 0;

  await db.$transaction(async (tx) => {
    if (pid) {
      const where = { patientId: pid };
      // Estudios cargados por el paciente (o extraídos/importados): se eliminan con sus archivos.
      const removable = await tx.medicalRecord.findMany({ where: { patientId: pid, report: null }, select: { id: true, files: { select: { storageKey: true } } } });
      for (const r of removable) for (const f of r.files) storageKeys.push(f.storageKey);
      retainedReports = await tx.medicalReport.count({ where });
      const ids = removable.map((r) => r.id);
      deleted.importItems = (await tx.importItem.deleteMany({ where: { recordId: { in: ids } } })).count;
      await tx.medication.updateMany({ where: { sourceRecordId: { in: ids } }, data: { sourceRecordId: null } });
      deleted.records = (await tx.medicalRecord.deleteMany({ where: { id: { in: ids } } })).count;
      deleted.reminders = (await tx.reminder.deleteMany({ where })).count;
      deleted.healthEvents = (await tx.healthEvent.deleteMany({ where })).count;
      deleted.medications = (await tx.medication.deleteMany({ where })).count;
      deleted.allergies = (await tx.allergy.deleteMany({ where })).count;
      deleted.conditions = (await tx.condition.deleteMany({ where })).count;
      deleted.surgeries = (await tx.surgery.deleteMany({ where })).count;
      deleted.hospitalizations = (await tx.hospitalization.deleteMany({ where })).count;
      deleted.vaccinations = (await tx.vaccination.deleteMany({ where })).count;
      deleted.familyHistory = (await tx.familyHistory.deleteMany({ where })).count;
      deleted.personalMetrics = (await tx.personalMetric.deleteMany({ where })).count;
      deleted.emergencyContacts = (await tx.emergencyContact.deleteMany({ where })).count;
      deleted.favorites = (await tx.favorite.deleteMany({ where })).count;
      deleted.shareLinks = (await tx.shareLink.deleteMany({ where })).count;
      deleted.importBatches = (await tx.importBatch.deleteMany({ where })).count;
      deleted.linkCodes = (await tx.patientLinkCode.deleteMany({ where })).count;
      deleted.externalReferences = (await tx.externalReference.deleteMany({ where })).count;
      await tx.emergencyProfile.deleteMany({ where });
      await tx.healthProfile.deleteMany({ where });
      // Instituciones privadas que ya no usa ningún dato conservado.
      await tx.institution.deleteMany({ where: { patientId: pid, records: { none: {} } } });
      await tx.patientProfile.update({
        where: { id: pid },
        data:
          retainedReports > 0
            ? // Custodia: identificación mínima sellada (no visible en la app) para los informes conservados.
              { deletedAt: now, phone: null, province: null, city: null }
            : { deletedAt: now, firstName: "", lastName: "", dateOfBirth: null, sex: null, documentId: null, phone: null, province: null, city: null },
      });
    }
    // Como responsable de otras personas: los vínculos terminan (las personas no se tocan).
    await tx.caregiverLink.updateMany({ where: { accountUserId: userId, status: { not: "REVOKED" } }, data: { status: "REVOKED", revokedAt: now, revokedById: userId, revokeReason: "account_deleted" } });
    // Como médico: se cortan los accesos vigentes (sus informes firmados se conservan).
    await tx.accessGrant.updateMany({ where: { doctorUserId: userId, status: "ACTIVE" }, data: { status: "REVOKED", revokedAt: now } });
    await tx.session.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.passwordResetToken.deleteMany({ where: { userId } });
    await tx.emailVerificationToken.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.notificationPreference.deleteMany({ where: { userId } });
    await tx.user.update({
      where: { id: userId },
      data: {
        status: "DELETED",
        deletedAt: now,
        email: `eliminada+${userId}@cuentas.invalid`,
        firstName: "Cuenta",
        lastName: "eliminada",
        passwordHash: await hashPassword(randomBytes(32).toString("base64url")),
        mfaSecretEnc: null,
        mfaEnabledAt: null,
      },
    });
  });
  // Los archivos se borran del almacenamiento después del commit (si falla, quedan huérfanos sin referencia; nunca al revés).
  const storage = getStorage();
  for (const key of storageKeys) await storage.delete(key).catch(() => undefined);
  deleted.files = storageKeys.length;
  await audit({ action: "ACCOUNT_DELETED", actorType: "SYSTEM", subjectPatientId: pid, resourceType: "USER", resourceId: userId, metadata: { count: Object.values(deleted).reduce((a, b) => a + b, 0), resultCount: retainedReports } });
  return { userId, deleted, retainedReports };
}

/** Job periódico: purga las cuentas cuyo plazo de gracia venció. */
export async function purgeDueAccounts(now: Date = new Date()): Promise<PurgeReport[]> {
  const due = await db.user.findMany({ where: { deletedAt: null, deletionScheduledFor: { lte: now } }, select: { id: true }, take: 20 });
  const out: PurgeReport[] = [];
  for (const u of due) {
    const r = await purgeAccount(u.id, now).catch((e) => {
      console.error("[privacy] purga fallida", e instanceof Error ? e.message : "error");
      return null;
    });
    if (r) out.push(r);
  }
  return out;
}
