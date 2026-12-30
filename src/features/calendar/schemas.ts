import { z } from "zod";
import { optText, optTime, reqText } from "@/lib/zod-helpers";
import { parseDateOnly } from "@/lib/text";

export const EVENT_TYPE_LABELS = { APPOINTMENT: "Consulta", STUDY: "Estudio programado", CHECKUP: "Control" } as const;

export const eventSchema = z
  .object({
    type: z.enum(["APPOINTMENT", "STUDY", "CHECKUP"], { error: "Elegí el tipo" }),
    title: reqText(120, "Escribí de qué se trata"),
    precision: z.enum(["DAY", "MONTH"]),
    date: z.string().trim().optional(),
    month: z.string().trim().optional(),
    time: optTime,
    professionalName: optText(120),
    institution: optText(120),
    notes: optText(300),
    remind: z.boolean(),
    remindAt: optTime,
  })
  .transform((v, ctx) => {
    let date: Date | null = null;
    if (v.precision === "DAY") {
      date = v.date ? parseDateOnly(v.date) : null;
      if (!date) ctx.addIssue({ code: "custom", path: ["date"], message: "Elegí la fecha" });
    } else {
      const m = v.month && /^\d{4}-\d{2}$/.test(v.month) ? new Date(`${v.month}-01T00:00:00Z`) : null;
      date = m && !Number.isNaN(m.getTime()) ? m : null;
      if (!date) ctx.addIssue({ code: "custom", path: ["month"], message: "Elegí el mes" });
    }
    if (date && (date.getUTCFullYear() < 1900 || date.getUTCFullYear() > new Date().getUTCFullYear() + 20)) ctx.addIssue({ code: "custom", path: [v.precision === "DAY" ? "date" : "month"], message: "Fecha no válida" });
    if (v.remind && !v.remindAt) ctx.addIssue({ code: "custom", path: ["remindAt"], message: "Elegí la hora del aviso" });
    return { ...v, date: date ?? new Date(0), remindAt: v.remind ? v.remindAt : null };
  });
