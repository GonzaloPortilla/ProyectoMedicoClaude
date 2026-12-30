import "server-only";
import { db } from "@/server/db";
import { eventWhen } from "@/server/reminders/service";
import { arDay } from "@/server/reminders/schedule";

/** Opciones para el formulario: sólo medicación ACTUAL y eventos futuros del paciente. */
export async function reminderFormOptions(patientId: string) {
  const [meds, events] = await Promise.all([
    db.medication.findMany({ where: { patientId, status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, doseAmount: true, doseUnit: true, dosage: true, scheduleTimes: true } }),
    db.healthEvent.findMany({ where: { patientId, date: { gte: new Date(arDay(new Date()).getTime() - 31 * 86_400_000) } }, orderBy: { date: "asc" }, take: 100, select: { id: true, title: true, type: true, date: true, time: true, precision: true } }),
  ]);
  return {
    medications: meds.map((m) => ({ ...m, doseAmount: m.doseAmount?.toString() ?? null })),
    events: events.map((e) => ({ id: e.id, title: e.title, type: e.type, when: eventWhen(e) })),
  };
}
