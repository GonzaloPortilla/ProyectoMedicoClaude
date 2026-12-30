import "server-only";
import type { DoctorAccess, PermissionKey } from "@/server/access/policy";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { audit, type AuditContext } from "@/server/audit/log";
import { decrypt, encrypt, hmac, safeEqual } from "@/server/crypto/keys";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { HEALTH_SECTION_KEYS, type ResourceRef } from "@/features/access/resources";
import { hashToken, isTokenShape, isWeakPin, newPin, newToken } from "@/server/sharing/tokens";
import { personIsActive } from "@/server/persons/access";

/**
 * ENLACES PARA PROFESIONALES EXTERNOS (sin cuenta).
 *
 * Segunda alternativa al código de vinculación: el paciente elige qué compartir y por cuánto
 * tiempo, y obtiene un enlace (y su QR) con un token aleatorio de 256 bits. El enlace:
 *  - vence (se verifica en CADA request contra la base);
 *  - se puede revocar (efecto inmediato, incluidos los enlaces a archivos);
 *  - sólo da lectura de las secciones y categorías elegidas;
 *  - puede pedir un PIN, con bloqueo ante intentos repetidos;
 *  - queda auditado (aperturas, vistas, archivos, PIN fallidos).
 */

export const SHARE_DURATIONS = [
  { value: "30m", label: "30 minutos", ms: 30 * 60_000 },
  { value: "1h", label: "1 hora", ms: 60 * 60_000 },
  { value: "2h", label: "2 horas", ms: 2 * 60 * 60_000 },
  { value: "24h", label: "24 horas", ms: 24 * 60 * 60_000 },
  { value: "7d", label: "7 días", ms: 7 * 24 * 60 * 60_000 },
  { value: "custom", label: "Hasta una fecha y hora", ms: null },
] as const;
export type ShareDuration = (typeof SHARE_DURATIONS)[number]["value"];

/** Límite máximo de un enlace (también para la duración personalizada). */
export const MAX_SHARE_MS = 30 * 24 * 60 * 60_000;
/** Intentos de PIN: 5 seguidos bloquean 15 minutos; 10 en total revocan el enlace. */
export const PIN_MAX_CONSECUTIVE = 5;
export const PIN_LOCK_MS = 15 * 60_000;
export const PIN_MAX_TOTAL = 10;
/** La sesión del invitado tras ingresar el PIN dura como máximo 2 horas (o lo que quede del enlace). */
const GUEST_SESSION_MS = 2 * 60 * 60_000;

export type ShareInput = {
  resources: ResourceRef[];
  duration: ShareDuration;
  customUntil: Date | null;
  label: string | null;
  pin: { mode: "none" } | { mode: "generate" } | { mode: "custom"; value: string };
};

type Fail = { ok: false; field?: string; error: string };

export function shareUrl(token: string) {
  return `${env.APP_URL.replace(/\/$/, "")}/s/${token}`;
}

export async function createShareLink(
  patientId: string,
  userId: string,
  input: ShareInput,
  ctx: AuditContext = {},
  now: Date = new Date(),
): Promise<{ ok: true; id: string; token: string; url: string; pin: string | null; expiresAt: Date } | Fail> {
  // Recursos válidos: secciones conocidas y categorías activas (lo demás se descarta).
  const categories = new Set((await db.medicalCategory.findMany({ where: { isActive: true }, select: { slug: true } })).map((c) => c.slug));
  const resources = [...new Map(input.resources.filter((r) => (r.type === "HEALTH_SECTION" ? (HEALTH_SECTION_KEYS as readonly string[]).includes(r.key) : categories.has(r.key))).map((r) => [`${r.type}:${r.key}`, r])).values()];
  if (!resources.length) return { ok: false, field: "resources", error: "Elegí al menos una sección o categoría para compartir." };

  let expiresAt: Date;
  const preset = SHARE_DURATIONS.find((d) => d.value === input.duration);
  if (!preset) return { ok: false, field: "duration", error: "Elegí una duración." };
  if (preset.ms) expiresAt = new Date(now.getTime() + preset.ms);
  else {
    if (!input.customUntil || Number.isNaN(input.customUntil.getTime())) return { ok: false, field: "customUntil", error: "Indicá hasta cuándo." };
    if (input.customUntil.getTime() < now.getTime() + 10 * 60_000) return { ok: false, field: "customUntil", error: "Tiene que ser al menos 10 minutos en el futuro." };
    if (input.customUntil.getTime() > now.getTime() + MAX_SHARE_MS) return { ok: false, field: "customUntil", error: "El máximo es 30 días." };
    expiresAt = input.customUntil;
  }

  let pin: string | null = null;
  if (input.pin.mode === "generate") pin = newPin();
  if (input.pin.mode === "custom") {
    if (!/^\d{6,8}$/.test(input.pin.value)) return { ok: false, field: "pin", error: "El PIN debe tener entre 6 y 8 números." };
    if (isWeakPin(input.pin.value)) return { ok: false, field: "pin", error: "Elegí un PIN menos predecible (no repetido ni consecutivo)." };
    pin = input.pin.value;
  }

  const token = newToken();
  const link = await db.shareLink.create({
    data: {
      patientId,
      createdById: userId,
      label: input.label,
      tokenHash: hashToken(token),
      tokenEnc: encrypt("share-token", token),
      pinHash: pin ? await hashPassword(pin) : null,
      expiresAt,
      resources: { create: resources.map((r) => ({ resourceType: r.type, resourceKey: r.key })) },
    },
    select: { id: true },
  });
  await audit(
    {
      action: "SHARE_LINK_CREATED",
      actorType: "PATIENT",
      actorUserId: userId,
      subjectPatientId: patientId,
      resourceType: "SHARE_LINK",
      resourceId: link.id,
      metadata: {
        linkId: link.id,
        sections: resources.filter((r) => r.type === "HEALTH_SECTION").map((r) => r.key),
        categories: resources.filter((r) => r.type === "RECORD_CATEGORY").map((r) => r.key),
        expiresAt: expiresAt.toISOString(),
        kind: pin ? "pin" : "no_pin",
      },
    },
    ctx,
  );
  return { ok: true, id: link.id, token, url: shareUrl(token), pin, expiresAt };
}

export type ShareStatus = "active" | "expired" | "revoked";
const statusOf = (l: { revokedAt: Date | null; expiresAt: Date }, now: Date): ShareStatus => (l.revokedAt ? "revoked" : l.expiresAt <= now ? "expired" : "active");

/** Accesos compartidos del paciente. El enlace sólo se vuelve a mostrar mientras está vigente. */
export async function listShareLinks(patientId: string, now: Date = new Date()) {
  const links = await db.shareLink.findMany({
    where: { patientId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true, label: true, tokenEnc: true, pinHash: true, expiresAt: true, revokedAt: true, revokedReason: true, openCount: true, lastOpenedAt: true, createdAt: true, resources: { select: { resourceType: true, resourceKey: true } } },
  });
  return links.map(({ tokenEnc, pinHash, ...l }) => {
    const status = statusOf(l, now);
    return { ...l, status, hasPin: !!pinHash, url: status === "active" ? shareUrl(decrypt("share-token", tokenEnc)) : null };
  });
}

export async function getShareLink(patientId: string, id: string, now: Date = new Date()) {
  if (!id || id.length > 64) return null;
  return (await listShareLinks(patientId, now)).find((l) => l.id === id) ?? null;
}

/** Revocación inmediata: el enlace y sus enlaces a archivos dejan de funcionar en la siguiente request. */
export async function revokeShareLink(patientId: string, userId: string, id: string, ctx: AuditContext = {}): Promise<boolean> {
  if (!id || id.length > 64) return false;
  const { count } = await db.shareLink.updateMany({ where: { id, patientId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "patient" } });
  if (!count) return false;
  await audit({ action: "SHARE_LINK_REVOKED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "SHARE_LINK", resourceId: id, metadata: { linkId: id, reason: "patient" } }, ctx);
  return true;
}

/** Permisos del enlace con la misma forma que un acceso médico: reutiliza las lecturas filtradas. */
export type ShareAccess = DoctorAccess & { linkId: string };

export type ResolvedShare =
  | { status: "invalid" | "expired" | "revoked" }
  | { status: "ok"; linkId: string; patientId: string; patientName: string; expiresAt: Date; needsPin: boolean; access: ShareAccess; label: string | null };

/** Resuelve un token. Se llama en CADA request del invitado (página o archivo). */
export async function resolveShareToken(token: unknown, now: Date = new Date()): Promise<ResolvedShare> {
  if (!isTokenShape(token)) return { status: "invalid" };
  const link = await db.shareLink.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      patientId: true,
      label: true,
      pinHash: true,
      expiresAt: true,
      revokedAt: true,
      resources: { select: { resourceType: true, resourceKey: true } },
      patient: { select: { firstName: true, lastName: true } },
    },
  });
  if (!link) return { status: "invalid" };
  if (link.revokedAt || !(await personIsActive(link.patientId))) return { status: "revoked" };
  if (link.expiresAt <= now) return { status: "expired" };
  const permissions = new Set(link.resources.map((r) => `${r.resourceType}:${r.resourceKey}:VIEW` as PermissionKey));
  return {
    status: "ok",
    linkId: link.id,
    patientId: link.patientId,
    patientName: `${link.patient.firstName} ${link.patient.lastName}`,
    expiresAt: link.expiresAt,
    needsPin: !!link.pinHash,
    label: link.label,
    access: { grantId: "", doctorUserId: "", patientId: link.patientId, expiresAt: link.expiresAt, permissions, linkId: link.id },
  };
}

export type PinResult = "ok" | "wrong" | "locked" | "revoked" | "unavailable";

/**
 * Verificación del PIN con protección contra fuerza bruta en la base (vale con varias
 * instancias): 5 errores seguidos bloquean 15 minutos y 10 en total revocan el enlace.
 */
export async function verifySharePin(token: unknown, pin: string, ctx: AuditContext = {}, now: Date = new Date()): Promise<PinResult> {
  if (!isTokenShape(token)) return "unavailable";
  const link = await db.shareLink.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true, patientId: true, pinHash: true, pinLockedUntil: true, revokedAt: true, expiresAt: true } });
  if (!link || link.revokedAt || link.expiresAt <= now) return link?.revokedAt ? "revoked" : "unavailable";
  if (!link.pinHash) return "ok";
  if (link.pinLockedUntil && link.pinLockedUntil > now) return "locked";

  const valid = /^\d{6,8}$/.test(pin) && (await verifyPassword(link.pinHash, pin));
  if (valid) {
    await db.shareLink.update({ where: { id: link.id }, data: { pinFailedCount: 0, pinLockedUntil: null } });
    return "ok";
  }
  // Incremento atómico: intentos simultáneos cuentan todos.
  const after = await db.shareLink.update({ where: { id: link.id }, data: { pinFailedCount: { increment: 1 }, pinTotalFails: { increment: 1 } }, select: { pinFailedCount: true, pinTotalFails: true } });
  const base = { actorType: "GUEST" as const, subjectPatientId: link.patientId, resourceType: "SHARE_LINK", resourceId: link.id };
  await audit({ ...base, action: "SHARE_LINK_PIN_FAILED", outcome: "FAILURE", metadata: { linkId: link.id } }, ctx);
  if (after.pinTotalFails >= PIN_MAX_TOTAL) {
    await db.shareLink.updateMany({ where: { id: link.id, revokedAt: null }, data: { revokedAt: now, revokedReason: "pin_attempts" } });
    await audit({ ...base, action: "SHARE_LINK_REVOKED", actorType: "SYSTEM", metadata: { linkId: link.id, reason: "pin_attempts" } }, ctx);
    return "revoked";
  }
  if (after.pinFailedCount >= PIN_MAX_CONSECUTIVE) {
    await db.shareLink.update({ where: { id: link.id }, data: { pinLockedUntil: new Date(now.getTime() + PIN_LOCK_MS), pinFailedCount: 0 } });
    await audit({ ...base, action: "SHARE_LINK_LOCKED", outcome: "FAILURE", metadata: { linkId: link.id, lockedMinutes: PIN_LOCK_MS / 60_000 } }, ctx);
    return "locked";
  }
  return "wrong";
}

// ── Sesión del invitado (después del PIN) ────────────────────────────────────

export const guestCookieName = (linkId: string) => `vitalia_share_${linkId}`;

export function signGuestSession(linkId: string, linkExpiresAt: Date, now: Date = new Date()) {
  const exp = Math.min(linkExpiresAt.getTime(), now.getTime() + GUEST_SESSION_MS);
  return { value: `${exp}.${hmac("share-session", `${linkId}|${exp}`)}`, expires: new Date(exp) };
}

export function verifyGuestSession(linkId: string, value: string | undefined, now: Date = new Date()): boolean {
  if (!value) return false;
  const [exp, sig] = value.split(".");
  if (!exp || !sig || !/^\d{1,16}$/.test(exp) || Number(exp) <= now.getTime()) return false;
  return safeEqual(sig, hmac("share-session", `${linkId}|${exp}`));
}

/** Registra la apertura (como máximo una vez cada 30 minutos por enlace, para no inundar la actividad). */
export async function recordShareOpened(linkId: string, patientId: string, ctx: AuditContext = {}, now: Date = new Date()) {
  const recent = new Date(now.getTime() - 30 * 60_000);
  const { count } = await db.shareLink.updateMany({ where: { id: linkId, OR: [{ lastOpenedAt: null }, { lastOpenedAt: { lt: recent } }] }, data: { lastOpenedAt: now, openCount: { increment: 1 } } });
  if (count) await audit({ action: "SHARE_LINK_OPENED", actorType: "GUEST", subjectPatientId: patientId, resourceType: "SHARE_LINK", resourceId: linkId, metadata: { linkId } }, ctx);
}

const ACTIVITY_TEXT: Partial<Record<string, string>> = {
  SHARE_LINK_CREATED: "Creaste el acceso temporal",
  SHARE_LINK_OPENED: "Se abrió el acceso temporal",
  SHARE_LINK_PIN_FAILED: "Alguien ingresó un PIN incorrecto",
  SHARE_LINK_LOCKED: "Se bloqueó temporalmente por intentos fallidos de PIN",
  SHARE_LINK_REVOKED: "Se revocó el acceso",
};

/** Actividad de UN enlace, en lenguaje claro, sólo para su paciente dueño. */
export async function listShareActivity(patientId: string, linkId: string) {
  const events = await db.auditEvent.findMany({
    where: { subjectPatientId: patientId, metadata: { path: ["linkId"], equals: linkId } },
    orderBy: { seq: "desc" },
    take: 200,
    select: { id: true, createdAt: true, action: true, actorType: true, resourceType: true, resourceId: true, metadata: true },
  });
  const fileIds = events.filter((e) => e.resourceType === "MEDICAL_FILE" && e.resourceId).map((e) => e.resourceId!);
  const files = fileIds.length ? await db.medicalFile.findMany({ where: { id: { in: fileIds }, patientId }, select: { id: true, recordId: true } }) : [];
  const recordIds = [...events.filter((e) => e.resourceType === "MEDICAL_RECORD" && e.resourceId).map((e) => e.resourceId!), ...files.map((f) => f.recordId)];
  const records = recordIds.length ? await db.medicalRecord.findMany({ where: { id: { in: recordIds }, patientId }, select: { id: true, title: true } }) : [];
  const title = (recordId: string | undefined) => records.find((r) => r.id === recordId)?.title;
  return events.map((e) => {
    let text = ACTIVITY_TEXT[e.action] ?? e.action;
    if (e.action === "RECORD_VIEWED") text = `Se visualizó «${title(e.resourceId ?? undefined) ?? "un registro eliminado"}»`;
    if (e.action === "FILE_VIEWED" || e.action === "FILE_DOWNLOADED") {
      const t = title(files.find((f) => f.id === e.resourceId)?.recordId);
      text = `${e.action === "FILE_VIEWED" ? "Se abrió" : "Se descargó"} el documento de «${t ?? "un registro eliminado"}»`;
    }
    if (e.action === "SHARE_LINK_REVOKED" && (e.metadata as { reason?: string } | null)?.reason === "pin_attempts") text = "Se revocó automáticamente por demasiados intentos de PIN";
    return { id: e.id, at: e.createdAt, text, warning: ["SHARE_LINK_PIN_FAILED", "SHARE_LINK_LOCKED"].includes(e.action) };
  });
}
