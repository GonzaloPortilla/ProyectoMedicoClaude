import "server-only";
import type { ReminderFrequency, ReminderType } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { notify } from "@/server/notifications/notify";
import { arDay, computeNextRun, TIME_RE, type ScheduleInput } from "@/server/reminders/schedule";
import { reminderText } from "@/features/reminders/text";

/**
 * RECORDATORIOS del paciente: medicamentos, consultas, estudios y controles.
 * Sólo repiten lo que el paciente cargó ("Enalapril 10 mg — 09:00"). Nunca proponen dosis,
 * cambios ni suspensiones: el texto sale de plantillas fijas (reminders/text.ts).
 */

export type ReminderInput = {
  type: ReminderType;
  title: string;
  note: string | null;
  medicationId: string | null;
  eventId: string | null;
  frequency: ReminderFrequency;
  timeOfDay: string;
  daysOfWeek: number[];
  dayOfMonth: number | null;
  startDate: Date;
  endDate: Date | null;
};

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };

/** Si un aviso se perdió hace más de esto (servidor apagado), no se envía tarde: se pasa al próximo. */
export const MISSED_GRACE_MS = 6 * 3600_000;

const schedule = (r: Pick<ReminderInput, "frequency" | "timeOfDay" | "daysOfWeek" | "dayOfMonth" | "startDate" | "endDate">): ScheduleInput => ({
  frequency: r.frequency,
  timeOfDay: r.timeOfDay,
  daysOfWeek: r.daysOfWeek,
  dayOfMonth: r.dayOfMonth,
  startDate: r.startDate,
  endDate: r.endDate,
});

async function validate(patientId: string, input: ReminderInput): Promise<Result<{ title: string }>> {
  if (!TIME_RE.test(input.timeOfDay)) return { ok: false, field: "timeOfDay", error: "Elegí un horario válido." };
  if (input.endDate && input.endDate < input.startDate) return { ok: false, field: "endDate", error: "La fecha de fin no puede ser anterior al inicio." };
  if (input.daysOfWeek.some((d) => d < 0 || d > 6)) return { ok: false, field: "daysOfWeek", error: "Días inválidos." };
  if (input.dayOfMonth !== null && (input.dayOfMonth < 1 || input.dayOfMonth > 31)) return { ok: false, field: "dayOfMonth", error: "Día del mes inválido." };
  let title = input.title.trim();
  // Lo vinculado tiene que ser del MISMO paciente.
  if (input.medicationId) {
    const med = await db.medication.findFirst({ where: { id: input.medicationId, patientId }, select: { name: true, status: true } });
    if (!med) return { ok: false, field: "medicationId", error: "Elegí una medicación de tu lista." };
    if (med.status !== "ACTIVE") return { ok: false, field: "medicationId", error: "Sólo se pueden programar recordatorios para medicación actual." };
    title ||= med.name;
  }
  if (input.eventId) {
    const ev = await db.healthEvent.findFirst({ where: { id: input.eventId, patientId }, select: { title: true } });
    if (!ev) return { ok: false, field: "eventId", error: "El evento no existe." };
    title ||= ev.title;
  }
  if (input.type === "MEDICATION" && !input.medicationId) return { ok: false, field: "medicationId", error: "Elegí la medicación." };
  if (!title) return { ok: false, field: "title", error: "Escribí qué querés recordar." };
  return { ok: true, title: title.slice(0, 120) };
}

export async function createReminder(patientId: string, userId: string, input: ReminderInput, now: Date = new Date()): Promise<Result<{ id: string }>> {
  const v = await validate(patientId, input);
  if (!v.ok) return v;
  const nextRunAt = computeNextRun(schedule(input), now);
  const r = await db.reminder.create({
    data: { patientId, userId, type: input.type, title: v.title, note: input.note, medicationId: input.medicationId, eventId: input.eventId, frequency: input.frequency, timeOfDay: input.timeOfDay, daysOfWeek: input.daysOfWeek, dayOfMonth: input.dayOfMonth, startDate: input.startDate, endDate: input.endDate, nextRunAt, enabled: true },
    select: { id: true },
  });
  return { ok: true, id: r.id };
}

export async function updateReminder(patientId: string, id: string, input: ReminderInput, now: Date = new Date()): Promise<Result> {
  const existing = await db.reminder.findFirst({ where: { id, patientId }, select: { enabled: true } });
  if (!existing) return { ok: false, error: "El recordatorio no existe." };
  const v = await validate(patientId, input);
  if (!v.ok) return v;
  await db.reminder.update({
    where: { id },
    data: { title: v.title, note: input.note, frequency: input.frequency, timeOfDay: input.timeOfDay, daysOfWeek: input.daysOfWeek, dayOfMonth: input.dayOfMonth, startDate: input.startDate, endDate: input.endDate, nextRunAt: existing.enabled ? computeNextRun(schedule(input), now) : null },
  });
  return { ok: true };
}

/** Activar / desactivar. Al reactivar se calcula el próximo aviso desde ahora (no se envían los perdidos). */
export async function setReminderEnabled(patientId: string, id: string, enabled: boolean, now: Date = new Date()): Promise<boolean> {
  const r = await db.reminder.findFirst({ where: { id, patientId }, include: { medication: { select: { status: true } } } });
  if (!r) return false;
  if (enabled && r.medication && r.medication.status !== "ACTIVE") return false;
  await db.reminder.update({ where: { id }, data: { enabled, nextRunAt: enabled ? computeNextRun(schedule(r), now) : null } });
  return true;
}

export async function deleteReminder(patientId: string, id: string): Promise<boolean> {
  return (await db.reminder.deleteMany({ where: { id, patientId } })).count > 0;
}

export async function listReminders(patientId: string) {
  return db.reminder.findMany({
    where: { patientId },
    orderBy: [{ enabled: "desc" }, { nextRunAt: "asc" }, { createdAt: "desc" }],
    include: {
      medication: { select: { id: true, name: true, doseAmount: true, doseUnit: true, dosage: true, status: true } },
      event: { select: { id: true, title: true, date: true, time: true, precision: true } },
    },
  });
}

export async function getReminder(patientId: string, id: string) {
  return db.reminder.findFirst({ where: { id, patientId } });
}

/** Desactiva los recordatorios de una medicación que dejó de ser actual. */
export async function disableMedicationReminders(patientId: string, medicationId: string) {
  await db.reminder.updateMany({ where: { patientId, medicationId }, data: { enabled: false, nextRunAt: null } });
}

const fmtDay = (d: Date) => d.toLocaleDateString("es-AR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const fmtMonth = (d: Date) => d.toLocaleDateString("es-AR", { timeZone: "UTC", month: "long", year: "numeric" });

export function eventWhen(e: { date: Date; time: string | null; precision: "DAY" | "MONTH" }, now: Date = new Date()): string {
  if (e.precision === "MONTH") return fmtMonth(e.date);
  const diff = Math.round((e.date.getTime() - arDay(now).getTime()) / 86_400_000);
  const day = diff === 0 ? "hoy" : diff === 1 ? "mañana" : fmtDay(e.date);
  return e.time ? `${day} a las ${e.time}` : day;
}

/**
 * Procesa los recordatorios vencidos: crea la notificación y programa el siguiente.
 * Idempotente (clave por recordatorio + horario): si dos workers lo corren, se avisa una vez.
 */
export async function runDueReminders(now: Date = new Date(), batch = 200): Promise<number> {
  const due = await db.reminder.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: batch,
    orderBy: { nextRunAt: "asc" },
    include: {
      user: { select: { status: true } },
      medication: { select: { name: true, doseAmount: true, doseUnit: true, dosage: true, status: true } },
      event: { select: { date: true, time: true, precision: true } },
    },
  });
  let sent = 0;
  for (const r of due) {
    const at = r.nextRunAt!;
    // Medicación que ya no es actual: el recordatorio se apaga, no se avisa.
    if (r.medication && r.medication.status !== "ACTIVE") {
      await db.reminder.update({ where: { id: r.id }, data: { enabled: false, nextRunAt: null } });
      continue;
    }
    const next = computeNextRun(schedule(r), now);
    const tooLate = now.getTime() - at.getTime() > MISSED_GRACE_MS;
    if (r.user.status === "ACTIVE" && !tooLate) {
      const title = reminderText({
        type: r.type,
        title: r.title,
        timeOfDay: r.timeOfDay,
        medication: r.medication ? { name: r.medication.name, doseAmount: r.medication.doseAmount?.toString() ?? null, doseUnit: r.medication.doseUnit, dosage: r.medication.dosage } : null,
        eventWhen: r.event ? eventWhen(r.event, now) : null,
      });
      const created = await notify(r.userId, "reminders", { type: "REMINDER", title, body: r.note, href: r.event ? "/patient/calendar" : "/patient/reminders", dedupeKey: `reminder:${r.id}:${at.toISOString()}` }, now);
      if (created) sent++;
    }
    await db.reminder.update({ where: { id: r.id }, data: { lastFiredAt: tooLate ? r.lastFiredAt : now, nextRunAt: next, enabled: next !== null } });
  }
  return sent;
}
