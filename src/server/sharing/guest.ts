import "server-only";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { canViewCategory, getPatientOverviewForDoctor, getRecordForDoctor } from "@/server/access/doctor-view";
import { viewableCategories } from "@/server/access/policy";
import { getTimeline } from "@/server/medical/timeline";
import { hmac, safeEqual } from "@/server/crypto/keys";
import { FILE_URL_TTL_MS, type FileDisposition } from "@/server/files/urls";
import { guestCookieName, resolveShareToken, verifyGuestSession, type ShareAccess } from "@/server/sharing/links";

/**
 * Lecturas para el profesional invitado. Usan EXACTAMENTE las mismas consultas filtradas que la
 * vista del médico registrado, con los permisos del enlace: lo no compartido no se consulta.
 */

export async function getGuestOverview(access: ShareAccess, token: string) {
  const allowed = viewableCategories(access);
  const [overview, timeline] = await Promise.all([
    getPatientOverviewForDoctor(access),
    allowed.length
      ? getTimeline(access.patientId, {}, { allowedCategories: allowed, recordHref: (id) => `/s/${token}/r/${id}`, healthHref: () => null, confirmedOnly: true })
      : Promise.resolve([]),
  ]);
  return { overview, timeline };
}

export function getGuestRecord(access: ShareAccess, recordId: string) {
  return getRecordForDoctor(access, recordId);
}

export async function auditGuestRecordView(access: ShareAccess, recordId: string, categorySlug: string, ctx: AuditContext = {}) {
  await audit({ action: "RECORD_VIEWED", actorType: "GUEST", subjectPatientId: access.patientId, resourceType: "MEDICAL_RECORD", resourceId: recordId, metadata: { linkId: access.linkId, categorySlug } }, ctx);
}

// ── Archivos del invitado ────────────────────────────────────────────────────
// No hay URLs públicas: cada pedido vuelve a validar el enlace (vigente, no revocado), el PIN
// (si corresponde), que el archivo sea de ese paciente y que su categoría esté compartida. La
// firma ata el enlace al enlace compartido + archivo + modo + vencimiento (10 minutos).

const payload = (linkId: string, fileId: string, disposition: FileDisposition, exp: number) => `${linkId}|${fileId}|${disposition}|${exp}`;

export function signedShareFileUrl(token: string, linkId: string, fileId: string, disposition: FileDisposition = "inline", now = Date.now()) {
  const exp = now + FILE_URL_TTL_MS;
  const params = new URLSearchParams({ exp: String(exp), sig: hmac("share-file", payload(linkId, fileId, disposition, exp)) });
  if (disposition === "attachment") params.set("download", "1");
  return `/s/${token}/files/${encodeURIComponent(fileId)}?${params.toString()}`;
}

export type ShareFileResult =
  | { status: 200; file: { id: string; storageKey: string; originalName: string; mimeType: string }; disposition: FileDisposition }
  | { status: 401 | 403 | 404 | 410; file: null };

export async function authorizeShareFile(
  token: unknown,
  fileId: string,
  params: { exp?: string | null; sig?: string | null; download?: string | null },
  cookies: (name: string) => string | undefined,
  ctx: AuditContext = {},
  now: Date = new Date(),
): Promise<ShareFileResult> {
  const share = await resolveShareToken(token, now);
  if (share.status !== "ok") return { status: share.status === "invalid" ? 404 : 410, file: null };
  if (share.needsPin && !verifyGuestSession(share.linkId, cookies(guestCookieName(share.linkId)), now)) return { status: 401, file: null };
  if (!fileId || fileId.length > 64) return { status: 404, file: null };

  const file = await db.medicalFile.findFirst({
    where: { id: fileId, patientId: share.patientId },
    select: { id: true, storageKey: true, originalName: true, mimeType: true, record: { select: { category: { select: { slug: true } } } } },
  });
  // Archivo de otro paciente o de una categoría no compartida: igual que inexistente.
  if (!file || !canViewCategory(share.access, file.record.category.slug)) return { status: 404, file: null };

  const { exp, sig } = params;
  const disposition: FileDisposition = params.download === "1" ? "attachment" : "inline";
  if (!exp || !sig || !/^\d{1,16}$/.test(exp) || sig.length > 100 || !safeEqual(sig, hmac("share-file", payload(share.linkId, file.id, disposition, Number(exp)))) || Number(exp) < now.getTime()) {
    return { status: 403, file: null };
  }
  await audit(
    {
      action: disposition === "attachment" ? "FILE_DOWNLOADED" : "FILE_VIEWED",
      actorType: "GUEST",
      subjectPatientId: share.patientId,
      resourceType: "MEDICAL_FILE",
      resourceId: file.id,
      metadata: { linkId: share.linkId, categorySlug: file.record.category.slug, mimeType: file.mimeType },
    },
    ctx,
  );
  return { status: 200, file: { id: file.id, storageKey: file.storageKey, originalName: file.originalName, mimeType: file.mimeType }, disposition };
}
