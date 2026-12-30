import "server-only";
import type { DatePrecision, HealthEventType } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { upsertInstitution } from "@/server/medical/institutions";
import { arDay, occurrencesBetween } from "@/server/reminders/schedule";
import { createReminder } from "@/server/reminders/service";

/**
 * AGENDA del paciente: consultas, estudios programados y controles que ÉL registra.
 * No es un sistema de turnos (no reserva nada) y no recomienda cuándo controlarse.
 */
export type EventInput = {
  type: HealthEventType;
  title: string;
  date: Date;
  time: string | null;
  precision: DatePrecision;
  professionalName: string | null;
  institution: string | null;
  notes: string | null;
  /** Aviso opcional: el día anterior (fecha exacta) o el 1.º del mes (sólo mes), a esta hora. */
  remindAt: string | null;
};

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };

const DAY = 86_400_000;

export async function createEvent(patientId: string, userId: string, input: EventInput, now: Date = new Date()): Promise<Result<{ id: string }>> {
  if (!input.title.trim()) return { ok: false, field: "title", error: "Escribí de qué se trata." };
  const date = input.precision === "MONTH" ? new Date(Date.UTC(input.date.getUTCFullYear(), input.date.getUTCMonth(), 1)) : input.date;
  const ev = await db.$transaction(async (tx) => {
    const inst = await upsertInstitution(tx, patientId, input.institution);
    return tx.healthEvent.create({
      data: { patientId, type: input.type, title: input.title.trim(), date, time: input.precision === "DAY" ? input.time : null, precision: input.precision, professionalName: input.professionalName, institutionId: inst?.id ?? null, notes: input.notes },
      select: { id: true },
    });
  });
  if (input.remindAt) {
    const remindDay = input.precision === "MONTH" ? date : new Date(date.getTime() - DAY);
    const startDate = remindDay < arDay(now) ? arDay(now) : remindDay;
    await createReminder(patientId, userId, { type: input.type, title: input.title.trim(), note: null, medicationId: null, eventId: ev.id, frequency: "ONCE", timeOfDay: input.remindAt, daysOfWeek: [], dayOfMonth: null, startDate, endDate: null }, now);
  }
  return { ok: true, id: ev.id };
}

export async function deleteEvent(patientId: string, id: string): Promise<boolean> {
  return (await db.healthEvent.deleteMany({ where: { id, patientId } })).count > 0;
}

export type AgendaItem = {
  key: string;
  kind: "APPOINTMENT" | "STUDY" | "CHECKUP" | "REMINDER" | "ACCESS_EXPIRY";
  title: string;
  date: Date;
  /** "DAY" con hora opcional, o "MONTH" (control sin fecha exacta). */
  precision: "DAY" | "MONTH";
  time: string | null;
  detail: string | null;
  href: string | null;
  eventId?: string;
};

/**
 * Lo próximo (y lo del último mes, para no perder lo reciente). Todo filtrado por paciente.
 * Los eventos que registró el paciente se muestran sin límite de fecha (un control puede ser en
 * un año); los recordatorios y vencimientos, sólo los de las próximas 2 semanas.
 */
export async function getAgenda(patientId: string, now: Date = new Date()) {
  const today = arDay(now);
  const from = new Date(today.getTime() - 30 * DAY);
  const soon = new Date(now.getTime() + 14 * DAY);
  const [events, reminders, links, grants] = await Promise.all([
    db.healthEvent.findMany({ where: { patientId, date: { gte: new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)) } }, take: 200, orderBy: [{ date: "asc" }, { time: "asc" }], include: { institution: { select: { name: true } }, reminders: { where: { enabled: true }, select: { id: true } } } }),
    db.reminder.findMany({ where: { patientId, enabled: true, nextRunAt: { not: null, lte: soon } }, include: { medication: { select: { name: true } } } }),
    db.shareLink.findMany({ where: { patientId, revokedAt: null, expiresAt: { gt: now, lte: soon } }, select: { id: true, label: true, expiresAt: true } }),
    db.accessGrant.findMany({ where: { patientId, status: "ACTIVE", revokedAt: null, expiresAt: { gt: now, lte: soon } }, select: { id: true, expiresAt: true, doctor: { select: { firstName: true, lastName: true } } } }),
  ]);
  const items: AgendaItem[] = events.map((e) => ({
    key: `e:${e.id}`,
    kind: e.type,
    title: e.title,
    date: e.date,
    precision: e.precision,
    time: e.time,
    detail: [e.professionalName, e.institution?.name, e.reminders.length ? "con recordatorio" : null].filter(Boolean).join(" · ") || null,
    href: null,
    eventId: e.id,
  }));
  // Recordatorios: sólo las próximas 2 semanas y como mucho 3 avisos por recordatorio (sin saturar la vista).
  for (const r of reminders) {
    if (r.eventId) continue; // ya se ve en su evento
    for (const at of occurrencesBetween(r, now, soon, 3)) {
      const local = new Date(at.getTime() - 3 * 3600_000);
      items.push({ key: `r:${r.id}:${at.toISOString()}`, kind: "REMINDER", title: r.medication ? r.medication.name : r.title, date: arDay(at), precision: "DAY", time: local.toISOString().slice(11, 16), detail: "Recordatorio", href: "/patient/reminders" });
    }
  }
  for (const l of links) items.push({ key: `s:${l.id}`, kind: "ACCESS_EXPIRY", title: `Vence el acceso temporal${l.label ? ` «${l.label}»` : ""}`, date: arDay(l.expiresAt), precision: "DAY", time: new Date(l.expiresAt.getTime() - 3 * 3600_000).toISOString().slice(11, 16), detail: null, href: `/patient/share/${l.id}` });
  for (const g of grants) items.push({ key: `g:${g.id}`, kind: "ACCESS_EXPIRY", title: `Vence el acceso de ${g.doctor.firstName} ${g.doctor.lastName}`, date: arDay(g.expiresAt!), precision: "DAY", time: new Date(g.expiresAt!.getTime() - 3 * 3600_000).toISOString().slice(11, 16), detail: null, href: "/patient/doctors" });
  items.sort((a, b) => a.date.getTime() - b.date.getTime() || (a.precision === "MONTH" ? 1 : 0) - (b.precision === "MONTH" ? 1 : 0) || (a.time ?? "99").localeCompare(b.time ?? "99"));
  const isPast = (i: AgendaItem) => (i.precision === "MONTH" ? new Date(Date.UTC(i.date.getUTCFullYear(), i.date.getUTCMonth() + 1, 1)) <= today : i.date < today);
  return { upcoming: items.filter((i) => !isPast(i)), recent: items.filter(isPast).reverse() };
}
