import "server-only";
import type { NotificationType } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { sendMail } from "@/server/mail/mailer";

/**
 * CENTRO DE NOTIFICACIONES.
 *
 * - Respeta las preferencias del usuario (interna, email; push queda para el futuro).
 * - Sin spam: claves de deduplicación, categorías que se pueden apagar, email opcional (opt-in)
 *   con un máximo diario, y emails GENÉRICOS (nunca datos clínicos: sólo "tenés una notificación").
 */

export type NotificationCategory = "reminders" | "access" | "processing";
export const MAX_EMAILS_PER_DAY = 5;

export const DEFAULT_PREFERENCES = { inApp: true, email: false, push: false, reminders: true, accessAlerts: true, processingAlerts: true, accessExpiryLeadMinutes: 60 };
export type Preferences = typeof DEFAULT_PREFERENCES;

export async function getPreferences(userId: string): Promise<Preferences> {
  const p = await db.notificationPreference.findUnique({ where: { userId } });
  return p ? { inApp: p.inApp, email: p.email, push: p.push, reminders: p.reminders, accessAlerts: p.accessAlerts, processingAlerts: p.processingAlerts, accessExpiryLeadMinutes: p.accessExpiryLeadMinutes } : DEFAULT_PREFERENCES;
}

export async function savePreferences(userId: string, prefs: Preferences) {
  await db.notificationPreference.upsert({ where: { userId }, create: { userId, ...prefs }, update: prefs });
}

const categoryEnabled = (p: Preferences, c: NotificationCategory) => (c === "reminders" ? p.reminders : c === "access" ? p.accessAlerts : p.processingAlerts);

export type NotifyInput = { type: NotificationType; title: string; body?: string | null; href?: string | null; dedupeKey?: string };

/** Crea una notificación si el usuario la quiere. Devuelve null si no corresponde o ya existía. */
export async function notify(userId: string, category: NotificationCategory, input: NotifyInput, now: Date = new Date()) {
  const prefs = await getPreferences(userId);
  if (!categoryEnabled(prefs, category) || (!prefs.inApp && !prefs.email)) return null;
  let created: { id: string } | null = null;
  try {
    created = await db.notification.create({
      // Con la interna apagada se registra igual (para el límite de emails) pero sin quedar "sin leer".
      data: { userId, type: input.type, title: input.title.slice(0, 200), body: input.body?.slice(0, 500) ?? null, href: input.href ?? null, dedupeKey: input.dedupeKey, readAt: prefs.inApp ? null : now, createdAt: now },
      select: { id: true },
    });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && (error as { code: string }).code === "P2002") return null; // duplicada
    throw error;
  }
  if (prefs.email) await maybeEmail(userId, created.id, now);
  return created;
}

async function maybeEmail(userId: string, notificationId: string, now: Date) {
  const since = new Date(now.getTime() - 24 * 3600_000);
  const sent = await db.notification.count({ where: { userId, emailedAt: { gte: since } } });
  if (sent >= MAX_EMAILS_PER_DAY) return;
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, firstName: true, status: true } });
  if (!user || user.status !== "ACTIVE") return;
  await sendMail({
    to: user.email,
    subject: "Tenés una notificación nueva en Vitalia",
    // Sin datos clínicos ni del contenido: el detalle sólo se ve dentro de la cuenta.
    text: `Hola ${user.firstName}:\n\nTenés una notificación nueva. Podés verla en tu cuenta:\n${new URL("/notifications", env.APP_URL).toString()}\n\nPodés cambiar qué avisos recibir en Configuración → Notificaciones.`,
  });
  await db.notification.update({ where: { id: notificationId }, data: { emailedAt: now } });
}

export async function listNotifications(userId: string, take = 50) {
  return db.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take, select: { id: true, type: true, title: true, body: true, href: true, readAt: true, createdAt: true } });
}

export async function unreadCount(userId: string) {
  return db.notification.count({ where: { userId, readAt: null } });
}

/** Marca como leídas (sólo las del propio usuario). */
export async function markRead(userId: string, ids: string[] | "all") {
  await db.notification.updateMany({ where: { userId, readAt: null, ...(ids === "all" ? {} : { id: { in: ids.slice(0, 200) } }) }, data: { readAt: new Date() } });
}

export async function openNotification(userId: string, id: string): Promise<string | null> {
  const n = await db.notification.findFirst({ where: { id, userId }, select: { href: true, readAt: true } });
  if (!n) return null;
  if (!n.readAt) await db.notification.update({ where: { id }, data: { readAt: new Date() } });
  return n.href;
}

/** Usuario dueño de un perfil de paciente (para avisarle). */
export async function patientUserId(patientId: string) {
  return (await db.patientProfile.findUnique({ where: { id: patientId }, select: { userId: true } }))?.userId ?? null;
}
