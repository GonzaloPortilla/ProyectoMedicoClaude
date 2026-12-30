import "server-only";
import { db } from "@/server/db";
import { notificationTargets } from "@/server/persons/access";
import { DEFAULT_PREFERENCES, notify } from "@/server/notifications/notify";

/**
 * Avisos de vencimiento de accesos (enlaces temporales y accesos de médicos).
 * Cada acceso se avisa UNA vez (clave de deduplicación), con la anticipación que eligió el paciente.
 */
const MAX_LEAD_MS = 24 * 3600_000;

function inWords(ms: number) {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `dentro de ${min} minuto${min === 1 ? "" : "s"}`;
  const h = Math.round(min / 60);
  return h === 1 ? "dentro de una hora" : `dentro de ${h} horas`;
}

export async function runAccessExpiryAlerts(now: Date = new Date()): Promise<number> {
  const horizon = new Date(now.getTime() + MAX_LEAD_MS);
  const [links, grants] = await Promise.all([
    db.shareLink.findMany({ where: { revokedAt: null, expiresAt: { gt: now, lte: horizon } }, select: { id: true, label: true, expiresAt: true, patientId: true } }),
    db.accessGrant.findMany({
      where: { status: "ACTIVE", revokedAt: null, expiresAt: { gt: now, lte: horizon } },
      select: { id: true, expiresAt: true, patientId: true, doctor: { select: { firstName: true, lastName: true } } },
    }),
  ]);
  // Avisa al titular o, para una persona a cargo, a quienes pueden gestionar sus accesos.
  const leadFor = async (userId: string) =>
    ((await db.notificationPreference.findUnique({ where: { userId }, select: { accessExpiryLeadMinutes: true } }))?.accessExpiryLeadMinutes ?? DEFAULT_PREFERENCES.accessExpiryLeadMinutes) * 60_000;
  let sent = 0;
  for (const l of links) {
    const left = l.expiresAt.getTime() - now.getTime();
    const name = l.label ? ` «${l.label}»` : "";
    for (const userId of await notificationTargets(l.patientId, "share")) {
      if (left > (await leadFor(userId))) continue;
      const n = await notify(userId, "access", { type: "ACCESS_EXPIRING", title: `Tu acceso temporal${name} vence ${inWords(left)}.`, href: `/patient/share/${l.id}`, dedupeKey: `share-expiry:${l.id}` }, now);
      if (n) sent++;
    }
  }
  for (const g of grants) {
    const left = g.expiresAt!.getTime() - now.getTime();
    for (const userId of await notificationTargets(g.patientId, "share")) {
      if (left > (await leadFor(userId))) continue;
      const n = await notify(userId, "access", { type: "ACCESS_EXPIRING", title: `El acceso de ${g.doctor.firstName} ${g.doctor.lastName} a tu información vence ${inWords(left)}.`, href: "/patient/doctors", dedupeKey: `grant-expiry:${g.id}` }, now);
      if (n) sent++;
    }
  }
  return sent;
}
