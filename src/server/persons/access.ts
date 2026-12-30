import "server-only";
import { db } from "@/server/db";

/**
 * CUENTA ≠ PERSONA (Fase 10).
 *
 * - `User` es la cuenta (credenciales, sesión, roles).
 * - `PatientProfile` es la persona cuya información de salud se guarda.
 * - Una cuenta es titular de su propia persona y puede administrar otras SOLO mediante un
 *   `CaregiverLink` en estado ACTIVE, con permisos explícitos. Declarar un vínculo no da acceso:
 *   primero tiene que verificarse (administrador o consentimiento del titular) y aceptarse.
 *
 * Toda la autorización de datos de pacientes pasa por acá.
 */

export type Capability = "view" | "edit" | "share" | "manage";
export const CAPABILITIES: readonly Capability[] = ["view", "edit", "share", "manage"];

export type PersonAccess = {
  patientId: string;
  firstName: string;
  lastName: string;
  /** La cuenta es la titular de esta persona. */
  own: boolean;
  caps: ReadonlySet<Capability>;
  linkId: string | null;
  relationship: string | null;
};

const ALL: ReadonlySet<Capability> = new Set(CAPABILITIES);

type LinkPerms = { canView: boolean; canEdit: boolean; canShare: boolean; canManage: boolean };
export function capsOf(l: LinkPerms): Set<Capability> {
  const c = new Set<Capability>();
  if (l.canView || l.canEdit || l.canShare || l.canManage) c.add("view"); // cualquier permiso implica ver
  if (l.canEdit) c.add("edit");
  if (l.canShare) c.add("share");
  if (l.canManage) c.add("manage");
  return c;
}

/** Acceso de una cuenta a una persona, o null si no tiene ninguno. Siempre consulta la base. */
export async function resolvePersonAccess(userId: string, patientId: string): Promise<PersonAccess | null> {
  const person = await db.patientProfile.findUnique({
    where: { id: patientId },
    select: {
      id: true,
      userId: true,
      firstName: true,
      lastName: true,
      deletedAt: true,
      caregiverLinks: {
        where: { accountUserId: userId, status: "ACTIVE" },
        select: { id: true, relationship: true, canView: true, canEdit: true, canShare: true, canManage: true },
        take: 1,
      },
    },
  });
  if (!person || person.deletedAt) return null;
  if (person.userId === userId) return { patientId: person.id, firstName: person.firstName, lastName: person.lastName, own: true, caps: ALL, linkId: null, relationship: null };
  const link = person.caregiverLinks[0];
  if (!link) return null;
  const caps = capsOf(link);
  if (!caps.size) return null;
  return { patientId: person.id, firstName: person.firstName, lastName: person.lastName, own: false, caps, linkId: link.id, relationship: link.relationship };
}

export async function canAccessPerson(userId: string, patientId: string, cap: Capability): Promise<boolean> {
  const a = await resolvePersonAccess(userId, patientId);
  return !!a && a.caps.has(cap);
}

/** Personas que la cuenta puede ver: la propia primero y luego las que administra (vínculo ACTIVE). */
export async function accountPersons(userId: string): Promise<PersonAccess[]> {
  const [own, links] = await Promise.all([
    db.patientProfile.findUnique({ where: { userId }, select: { id: true, firstName: true, lastName: true, deletedAt: true } }),
    db.caregiverLink.findMany({
      where: { accountUserId: userId, status: "ACTIVE", patient: { deletedAt: null } },
      orderBy: { activatedAt: "asc" },
      select: { id: true, relationship: true, canView: true, canEdit: true, canShare: true, canManage: true, patient: { select: { id: true, firstName: true, lastName: true } } },
    }),
  ]);
  const out: PersonAccess[] = [];
  if (own && !own.deletedAt) out.push({ patientId: own.id, firstName: own.firstName, lastName: own.lastName, own: true, caps: ALL, linkId: null, relationship: null });
  for (const l of links) {
    const caps = capsOf(l);
    if (caps.size) out.push({ patientId: l.patient.id, firstName: l.patient.firstName, lastName: l.patient.lastName, own: false, caps, linkId: l.id, relationship: l.relationship });
  }
  return out;
}

/**
 * ¿La persona está "activa" para terceros (médicos, enlaces, QR)? Su cuenta titular activa o,
 * si no tiene cuenta, al menos un responsable con vínculo ACTIVE y cuenta activa.
 */
export async function personIsActive(patientId: string): Promise<boolean> {
  const p = await db.patientProfile.findUnique({
    where: { id: patientId },
    select: { deletedAt: true, user: { select: { status: true } }, _count: { select: { caregiverLinks: { where: { status: "ACTIVE", account: { status: "ACTIVE" } } } } } },
  });
  if (!p || p.deletedAt) return false;
  if (p.user) return p.user.status === "ACTIVE";
  return p._count.caregiverLinks > 0;
}

/**
 * A quién avisar sobre una persona: su titular si tiene cuenta; si no, sus responsables
 * activos (con permiso de ver). Nunca a cuentas con vínculos pendientes o revocados.
 */
export async function notificationTargets(patientId: string, need: Capability = "view"): Promise<string[]> {
  const p = await db.patientProfile.findUnique({
    where: { id: patientId },
    select: { userId: true, caregiverLinks: { where: { status: "ACTIVE" }, select: { accountUserId: true, canView: true, canEdit: true, canShare: true, canManage: true } } },
  });
  if (!p) return [];
  const ids = new Set<string>();
  if (p.userId) ids.add(p.userId);
  else for (const l of p.caregiverLinks) if (capsOf(l).has(need)) ids.add(l.accountUserId);
  return [...ids];
}

export const personName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim() || "Paciente";
