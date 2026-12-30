import { z } from "zod";
import { optDate, optDecimal, optId, optText, reqText, TIME_RE } from "@/lib/zod-helpers";
import { DOSE_UNITS } from "@/features/medications/format";

export const MEDICATION_STATUSES = ["ACTIVE", "COMPLETED", "SUSPENDED", "HISTORICAL"] as const;

export const medicationSchema = z
  .object({
    name: reqText(120, "Escribí el nombre del medicamento"),
    activeIngredient: optText(120),
    doseAmount: optDecimal(100_000, "Ingresá la dosis como número (p. ej. 10 o 2,5)"),
    doseUnit: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || (DOSE_UNITS as readonly string[]).includes(v), "Unidad no válida"),
    frequency: optText(120),
    scheduleTimes: z.array(z.string().regex(TIME_RE, "Horario no válido")).max(8, "Máximo 8 horarios"),
    startedOn: optDate(),
    endedOn: optDate({ future: true }),
    status: z.enum(MEDICATION_STATUSES, { error: "Estado no válido" }),
    professionalName: optText(120),
    institution: optText(120),
    reason: optText(200),
    sourceRecordId: optId,
    notes: optText(500),
  })
  .superRefine((v, ctx) => {
    if (v.doseAmount && !v.doseUnit) ctx.addIssue({ code: "custom", path: ["doseUnit"], message: "Elegí la unidad" });
  });

export const statusChangeSchema = z.object({
  id: z.string().trim().min(1).max(64),
  status: z.enum(MEDICATION_STATUSES),
  endedOn: optDate(),
});
