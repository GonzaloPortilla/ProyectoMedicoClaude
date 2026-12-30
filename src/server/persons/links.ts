import "server-only";
import type { CaregiverRelationship, Sex } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { notify } from "@/server/notifications/notify";
import { resolvePersonAccess, type Capability } from "@/server/persons/access";

/**
 * VÍNCULOS entre cuentas y personas (Fase 10).
 *
 * Reglas:
 * - Declarar un vínculo NO da acceso. Estados: PENDING → VERIFIED → ACTIVE (→ REVOKED).
 * - Verifica un administrador (revisando la documentación declarada, fuera de la app) o la
 *   persona titular con cuenta propia (consentimiento). Después el responsable lo acepta.
 * - Muchos-a-muchos: un menor puede tener varios responsables, cada uno con sus permisos.
 * - Revocar no borra nada: el vínculo queda como historia y la auditoría lo registra.
 * - La mayoría de edad NO se aplica automáticamente (ver ARCHITECTURE.md).
 */

export type Perms = { canView: boolean; canEdit: boolean; canShare: boolean; canManage: boolean };
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };

export const RELATIONSHIPS: readonly CaregiverRelationship[] = ["PARENT", "LEGAL_GUARDIAN", "CHILD", "CAREGIVER", "OTHER"];
const capList = (p: Perms) => (Object.entries({ view: p.canView, edit: p.canEdit, share: p.canShare, manage: p.canManage }) as [Capability, boolean][]).filter(([, v]) => v).map(([k]) => k);

export type DependentInput = {
  firstName: string;
  lastName: string;
  dateOfBirth: Date | null;
  sex: Sex | null;
  relationship: CaregiverRelationship;
  evidenceType: string | null;
  note: string | null;
};

/** Crea una persona a cargo SIN cuenta propia y un vínculo PENDING (sin acceso hasta verificarse). */
export async function createDependent(userId: string, input: DependentInput, ctx: AuditContext = {}): Promise<Result<{ patientId: string; linkId: string }>> {
  if (!input.firstName.trim() || !input.lastName.trim()) return { ok: false, field: "firstName", error: "Completá nombre y apellido." };
  const open = await db.caregiverLink.count({ where: { accountUserId: userId, status: { in: ["PENDING", "VERIFIED"] } } });
  if (open >= 10) return { ok: false, error: "Tenés demasiadas solicitudes pendientes. Esperá a que se verifiquen." };
  const { person, link } = await db.$transaction(async (tx) => {
    const person = await tx.patientProfile.create({
      data: { firstName: input.firstName.trim(), lastName: input.lastName.trim(), dateOfBirth: input.dateOfBirth, sex: input.sex, createdByUserId: userId },
      select: { id: true },
    });
    const link = await tx.caregiverLink.create({
      data: { patientId: person.id, accountUserId: userId, requestedById: userId, relationship: input.relationship, evidenceType: input.evidenceType, note: input.note, canView: true, canEdit: true, canShare: true, canManage: true },
      select: { id: true },
    });
    return { person, link };
  });
  await audit({ action: "PERSON_CREATED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: person.id, resourceType: "PATIENT_PROFILE", resourceId: person.id }, ctx);
  await audit({ action: "CAREGIVER_LINK_REQUESTED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: person.id, resourceType: "CAREGIVER_LINK", resourceId: link.id, metadata: { relationship: input.relationship, status: "PENDING" } }, ctx);
  return { ok: true, patientId: person.id, linkId: link.id };
}

/**
 * Invita a otra cuenta (por email) a ser responsable de una persona.
 * - Si quien invita es la persona TITULAR (su propio perfil), es consentimiento: queda VERIFIED.
 * - Si invita un responsable con permiso de gestionar, queda PENDING (lo verifica un administrador).
 */
export async function inviteResponsible(
  inviterUserId: string,
  patientId: string,
  input: { email: string; relationship: CaregiverRelationship; perms: Perms; evidenceType: string | null },
  ctx: AuditContext = {},
): Promise<Result<{ linkId: string }>> {
  const access = await resolvePersonAccess(inviterUserId, patientId);
  if (!access || !access.caps.has("manage")) return { ok: false, error: "No tenés permiso para gestionar los responsables de esta persona." };
  const perms = { ...input.perms, canView: true };
  const invitee = await db.user.findUnique({ where: { email: input.email.trim().toLowerCase() }, select: { id: true, status: true, roles: { select: { role: true } }, patientProfile: { select: { id: true } } } });
  // Mismo mensaje exista o no la cuenta: no revela qué emails están registrados.
  const generic = { ok: false as const, field: "email", error: "No pudimos invitar a esa cuenta. Verificá que el email sea de una cuenta de paciente activa." };
  if (!invitee || invitee.status !== "ACTIVE" || !invitee.roles.some((r) => r.role === "PATIENT")) return generic;
  if (invitee.id === inviterUserId || invitee.patientProfile?.id === patientId) return { ok: false, field: "email", error: "No podés invitarte a vos mismo." };
  const exists = await db.caregiverLink.findFirst({ where: { patientId, accountUserId: invitee.id, status: { not: "REVOKED" } }, select: { id: true } });
  if (exists) return { ok: false, field: "email", error: "Esa cuenta ya tiene un vínculo con esta persona." };
  const consent = access.own;
  const link = await db.caregiverLink.create({
    data: {
      patientId,
      accountUserId: invitee.id,
      requestedById: inviterUserId,
      relationship: input.relationship,
      evidenceType: input.evidenceType,
      ...perms,
      ...(consent ? { status: "VERIFIED" as const, verificationMethod: "SUBJECT_CONSENT" as const, verifiedById: inviterUserId, verifiedAt: new Date() } : {}),
    },
    select: { id: true },
  });
  await audit({ action: "CAREGIVER_LINK_REQUESTED", actorType: "PATIENT", actorUserId: inviterUserId, subjectPatientId: patientId, resourceType: "CAREGIVER_LINK", resourceId: link.id, metadata: { relationship: input.relationship, capabilities: capList(perms), status: consent ? "VERIFIED" : "PENDING", accountUserId: invitee.id } }, ctx);
  if (consent) await audit({ action: "CAREGIVER_LINK_VERIFIED", actorType: "PATIENT", actorUserId: inviterUserId, subjectPatientId: patientId, resourceType: "CAREGIVER_LINK", resourceId: link.id, metadata: { verificationMethod: "SUBJECT_CONSENT" } }, ctx);
  await notify(invitee.id, "access", { type: "ACCESS_REQUEST", title: consent ? "Te invitaron a acompañar la información de salud de otra persona. Revisá la invitación." : "Te propusieron como responsable de una persona. Queda pendiente de verificación.", href: "/patient/family", dedupeKey: `caregiver-invite:${link.id}` }).catch(() => undefined);
  return { ok: true, linkId: link.id };
}

/** Administrador: verifica (o rechaza) un vínculo PENDING. Nunca ve información clínica. */
export async function decideLink(adminUserId: string, linkId: string, decision: "verify" | "reject", reason: string | null, ctx: AuditContext = {}): Promise<Result> {
  const link = await db.caregiverLink.findUnique({ where: { id: linkId }, select: { id: true, status: true, patientId: true, accountUserId: true } });
  if (!link || link.status !== "PENDING") return { ok: false, error: "El vínculo ya no está pendiente." };
  if (link.accountUserId === adminUserId) return { ok: false, error: "No podés verificar un vínculo propio." };
  if (decision === "reject" && !reason?.trim()) return { ok: false, field: "reason", error: "Indicá el motivo del rechazo." };
  const now = new Date();
  const updated = await db.caregiverLink.updateMany({
    where: { id: linkId, status: "PENDING" },
    data:
      decision === "verify"
        ? { status: "VERIFIED", verificationMethod: "ADMIN_REVIEW", verifiedById: adminUserId, verifiedAt: now }
        : { status: "REVOKED", revokedAt: now, revokedById: adminUserId, revokeReason: reason!.trim().slice(0, 300) },
  });
  if (!updated.count) return { ok: false, error: "El vínculo ya no está pendiente." };
  await audit(
    decision === "verify"
      ? { action: "CAREGIVER_LINK_VERIFIED", actorType: "ADMIN", actorUserId: adminUserId, subjectPatientId: link.patientId, resourceType: "CAREGIVER_LINK", resourceId: linkId, metadata: { verificationMethod: "ADMIN_REVIEW" } }
      : { action: "CAREGIVER_LINK_REVOKED", actorType: "ADMIN", actorUserId: adminUserId, subjectPatientId: link.patientId, resourceType: "CAREGIVER_LINK", resourceId: linkId, metadata: { reason: "rejected" } },
    ctx,
  );
  await notify(link.accountUserId, "access", { type: "ACCESS_REQUEST", title: decision === "verify" ? "Se verificó tu vínculo. Aceptalo para empezar a acompañar su información." : "No se pudo verificar tu vínculo.", href: "/patient/family", dedupeKey: `caregiver-decision:${linkId}` }).catch(() => undefined);
  return { ok: true };
}

/** El responsable acepta un vínculo VERIFIED (declara su responsabilidad) → ACTIVE. */
export async function acceptLink(userId: string, linkId: string, ctx: AuditContext = {}): Promise<Result> {
  const link = await db.caregiverLink.findFirst({ where: { id: linkId, accountUserId: userId }, select: { status: true, patientId: true } });
  if (!link || link.status !== "VERIFIED") return { ok: false, error: "El vínculo todavía no está verificado o ya no está disponible." };
  await db.caregiverLink.update({ where: { id: linkId }, data: { status: "ACTIVE", activatedAt: new Date() } });
  await audit({ action: "CAREGIVER_LINK_ACTIVATED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: link.patientId, resourceType: "CAREGIVER_LINK", resourceId: linkId }, ctx);
  return { ok: true };
}

/**
 * Revoca un vínculo. Pueden hacerlo:
 * - el propio responsable (deja de administrar);
 * - la persona titular con cuenta propia (sobre cualquiera de sus responsables);
 * - un responsable con permiso de gestionar, SOLO sobre invitaciones todavía no activas.
 *   Un corresponsable ACTIVO no puede quitar a otro (p. ej. un progenitor al otro): ese conflicto
 *   no lo resuelve la app; se gestiona con soporte/administración y la documentación legal.
 */
export async function revokeLink(userId: string, linkId: string, reason: string | null, ctx: AuditContext = {}): Promise<Result> {
  const link = await db.caregiverLink.findUnique({ where: { id: linkId }, select: { id: true, status: true, patientId: true, accountUserId: true } });
  if (!link || link.status === "REVOKED") return { ok: false, error: "El vínculo ya no está vigente." };
  let allowed = link.accountUserId === userId;
  if (!allowed) {
    const access = await resolvePersonAccess(userId, link.patientId);
    allowed = !!access && (access.own || (access.caps.has("manage") && link.status !== "ACTIVE"));
  }
  if (!allowed) return { ok: false, error: "No tenés permiso para revocar este vínculo." };
  // Si el último responsable de una persona sin cuenta se va, el perfil queda inaccesible (no se borra).
  await db.caregiverLink.update({ where: { id: linkId }, data: { status: "REVOKED", revokedAt: new Date(), revokedById: userId, revokeReason: reason?.slice(0, 300) ?? null } });
  // Sesiones que estaban viendo esa persona vuelven al perfil propio en la próxima request.
  await db.session.updateMany({ where: { userId: link.accountUserId, activePatientId: link.patientId }, data: { activePatientId: null } });
  await audit({ action: "CAREGIVER_LINK_REVOKED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: link.patientId, resourceType: "CAREGIVER_LINK", resourceId: linkId, metadata: { reason: link.accountUserId === userId ? "self" : "by_manager" } }, ctx);
  return { ok: true };
}

/** Cambia la persona activa de la sesión (validado contra los vínculos). */
export async function switchActivePerson(userId: string, sessionId: string, patientId: string, ctx: AuditContext = {}): Promise<Result<{ own: boolean }>> {
  const access = await resolvePersonAccess(userId, patientId);
  if (!access || !access.caps.has("view")) return { ok: false, error: "No tenés acceso a ese perfil." };
  await db.session.updateMany({ where: { id: sessionId, userId }, data: { activePatientId: access.own ? null : patientId } });
  await audit({ action: "ACTIVE_PERSON_CHANGED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "PATIENT_PROFILE", resourceId: patientId, metadata: { kind: access.own ? "own" : "dependent" } }, ctx);
  return { ok: true, own: access.own };
}

/** Datos básicos de una persona a cargo (sin cuenta propia), editables por quien tiene permiso de cargar. */
export async function updateDependentBasics(userId: string, patientId: string, input: { firstName: string; lastName: string; dateOfBirth: Date | null; sex: Sex | null }, ctx: AuditContext = {}): Promise<Result> {
  const access = await resolvePersonAccess(userId, patientId);
  if (!access || access.own || !access.caps.has("edit")) return { ok: false, error: "No tenés permiso para modificar este perfil." };
  const p = await db.patientProfile.findUniqueOrThrow({ where: { id: patientId }, select: { userId: true } });
  if (p.userId) return { ok: false, error: "Esta persona tiene cuenta propia: sus datos los modifica ella." };
  await db.patientProfile.update({ where: { id: patientId }, data: { firstName: input.firstName.trim(), lastName: input.lastName.trim(), dateOfBirth: input.dateOfBirth, sex: input.sex } });
  await audit({ action: "PROFILE_UPDATED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "PATIENT_PROFILE", resourceId: patientId, metadata: { fields: ["firstName", "lastName", "dateOfBirth", "sex"] } }, ctx);
  return { ok: true };
}

const linkSelect = {
  id: true,
  relationship: true,
  status: true,
  canView: true,
  canEdit: true,
  canShare: true,
  canManage: true,
  evidenceType: true,
  verificationMethod: true,
  verifiedAt: true,
  activatedAt: true,
  revokedAt: true,
  revokeReason: true,
  createdAt: true,
} as const;

/** Vínculos de la cuenta como responsable (todas las personas que administra o le propusieron). */
export function listMyLinks(userId: string) {
  return db.caregiverLink.findMany({
    where: { accountUserId: userId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 50,
    select: { ...linkSelect, patient: { select: { id: true, firstName: true, lastName: true, dateOfBirth: true, userId: true } } },
  });
}

/** Responsables de una persona (para su titular o para quien la gestiona). */
export async function listResponsibles(userId: string, patientId: string) {
  const access = await resolvePersonAccess(userId, patientId);
  if (!access || !(access.own || access.caps.has("manage"))) return null;
  return db.caregiverLink.findMany({
    where: { patientId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 50,
    select: { ...linkSelect, account: { select: { id: true, firstName: true, lastName: true } } },
  });
}

/** Cola del administrador: sólo datos del vínculo (nunca clínicos). */
export function listPendingLinksForAdmin() {
  return db.caregiverLink.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: {
      id: true,
      relationship: true,
      evidenceType: true,
      note: true,
      createdAt: true,
      account: { select: { firstName: true, lastName: true, email: true } },
      patient: { select: { firstName: true, lastName: true, dateOfBirth: true, userId: true } },
    },
  });
}
