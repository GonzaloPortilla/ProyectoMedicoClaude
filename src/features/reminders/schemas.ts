import { z } from "zod";
import { optDate, optId, optText, timeOfDay } from "@/lib/zod-helpers";

export const REMINDER_TYPES = ["MEDICATION", "APPOINTMENT", "STUDY", "CHECKUP"] as const;
export const REMINDER_FREQUENCIES = ["ONCE", "DAILY", "WEEKLY", "MONTHLY"] as const;

export const REMINDER_TYPE_LABELS: Record<(typeof REMINDER_TYPES)[number], string> = {
  MEDICATION: "Medicamento",
  APPOINTMENT: "Turno / consulta",
  STUDY: "Estudio",
  CHECKUP: "Control",
};

export const FREQUENCY_LABELS: Record<(typeof REMINDER_FREQUENCIES)[number], string> = {
  ONCE: "Una sola vez",
  DAILY: "Todos los días",
  WEEKLY: "Algunos días de la semana",
  MONTHLY: "Una vez por mes",
};

export const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

export const reminderSchema = z
  .object({
    type: z.enum(REMINDER_TYPES, { error: "Elegí qué querés recordar" }),
    title: optText(120),
    note: optText(300),
    medicationId: optId,
    eventId: optId,
    frequency: z.enum(REMINDER_FREQUENCIES, { error: "Elegí la frecuencia" }),
    timeOfDay,
    daysOfWeek: z.array(z.coerce.number().int().min(0).max(6)).max(7),
    dayOfMonth: z
      .string()
      .trim()
      .optional()
      .transform((v, ctx) => {
        if (!v) return null;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 31) {
          ctx.addIssue({ code: "custom", message: "Elegí un día entre 1 y 31" });
          return z.NEVER;
        }
        return n;
      }),
    startDate: optDate({ future: true }),
    endDate: optDate({ future: true }),
  })
  .superRefine((v, ctx) => {
    if (v.frequency === "WEEKLY" && v.daysOfWeek.length === 0) ctx.addIssue({ code: "custom", path: ["daysOfWeek"], message: "Elegí al menos un día" });
    if (v.frequency === "ONCE" && !v.startDate) ctx.addIssue({ code: "custom", path: ["startDate"], message: "Elegí la fecha" });
    if (v.type !== "MEDICATION" && !v.title && !v.eventId) ctx.addIssue({ code: "custom", path: ["title"], message: "Escribí qué querés recordar" });
  });
