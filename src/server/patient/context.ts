import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { authorizeRole, getCurrentSession, requireRole, type CurrentUser } from "@/server/auth/dal";
import { accountPersons, resolvePersonAccess, type Capability, type PersonAccess } from "@/server/persons/access";

/**
 * Contexto del paciente para la request actual.
 *
 * El patientId SIEMPRE se deriva de la sesión: es la persona ACTIVA (la propia o una persona a
 * cargo elegida con "Estás viendo"), validada contra los vínculos en cada request. Ninguna
 * consulta de información médica acepta un patientId que venga del navegador.
 */
export type PatientContext = {
  user: CurrentUser;
  /** Persona activa (sobre la que se lee y escribe). */
  patientId: string;
  /** Persona propia de la cuenta. */
  ownPatientId: string;
  person: PersonAccess;
};

export async function patientIdForUser(userId: string): Promise<string> {
  // Lectura (no escritura) en el caso normal; el perfil se crea sólo si falta.
  const existing = await db.patientProfile.findUnique({ where: { userId }, select: { id: true } });
  if (existing) return existing.id;
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { firstName: true, lastName: true } });
  const created = await db.patientProfile.upsert({ where: { userId }, create: { userId, firstName: user.firstName, lastName: user.lastName }, update: {}, select: { id: true } });
  return created.id;
}

/** Igual que patientIdForUser pero memoizado durante la request (layouts + página + acciones). */
const cachedPatientId = cache(patientIdForUser);

/** Persona activa de la sesión, validada. Si el vínculo ya no está ACTIVE, vuelve a la propia. */
const resolveActive = cache(async (user: CurrentUser): Promise<PatientContext> => {
  const ownPatientId = await cachedPatientId(user.id);
  const session = await getCurrentSession();
  const wanted = session?.activePatientId;
  if (wanted && wanted !== ownPatientId) {
    const access = await resolvePersonAccess(user.id, wanted);
    if (access?.caps.has("view")) return { user, patientId: access.patientId, ownPatientId, person: access };
    // Vínculo revocado o inexistente: se vuelve a la persona propia y se limpia la sesión.
    if (session) await db.session.updateMany({ where: { id: session.sessionId }, data: { activePatientId: null } });
  }
  const own = (await resolvePersonAccess(user.id, ownPatientId))!;
  return { user, patientId: ownPatientId, ownPatientId, person: own };
});

const DENIED_PATH = "/patient?sin-permiso=1";

/** Para páginas: redirige si no hay sesión, no es paciente o no tiene el permiso sobre la persona activa. */
export async function requirePatient(cap: Capability = "view"): Promise<PatientContext> {
  const user = await requireRole("PATIENT");
  const ctx = await resolveActive(user);
  if (!ctx.person.caps.has(cap)) redirect(DENIED_PATH);
  return ctx;
}

/** Campo oculto que cada formulario envía con la persona que mostraba (ver PersonFormGuard). */
export const PERSON_FIELD = "__person";

/**
 * Para server actions y route handlers: null si no corresponde.
 * - `cap`: permiso necesario sobre la persona activa (por defecto, cargar/editar).
 * - `formData`: si trae la persona que mostraba la página y no coincide con la activa (se
 *   cambió de perfil en otra pestaña), se rechaza: nunca se guarda en otro perfil por accidente.
 */
export async function authorizePatient(cap: Capability = "edit", formData?: FormData | null): Promise<PatientContext | null> {
  const user = await authorizeRole("PATIENT");
  if (!user) return null;
  const ctx = await resolveActive(user);
  if (!ctx.person.caps.has(cap)) return null;
  const shown = formData?.get(PERSON_FIELD);
  if (typeof shown === "string" && shown && shown !== ctx.patientId) return null;
  return ctx;
}

/** ¿El formulario se envió desde una página que mostraba otra persona? */
export async function personMismatch(formData: FormData): Promise<boolean> {
  const shown = formData.get(PERSON_FIELD);
  if (typeof shown !== "string" || !shown) return false;
  const user = await authorizeRole("PATIENT");
  if (!user) return false;
  const ctx = await resolveActive(user);
  return shown !== ctx.patientId;
}

export async function listAccountPersons(userId: string) {
  return accountPersons(userId);
}
