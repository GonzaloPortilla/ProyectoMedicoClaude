"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withFormErrors } from "@/server/action-errors";
import { safeValues, zodFieldErrors, type FormState } from "@/lib/form";
import { authorizePatient } from "@/server/patient/context";
import { requestContext } from "@/server/audit/request";
import { addMetric, deleteMetric } from "@/server/metrics/service";
import { METRIC_KEYS } from "@/features/metrics/config";
import { optText } from "@/lib/zod-helpers";

const FORBIDDEN: FormState = { status: "error", message: "No tenés permiso para realizar esta acción." };

const num = (msg: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const n = Number(v.replace(",", "."));
      if (!/^\d{1,4}([.,]\d{1,2})?$/.test(v) || !Number.isFinite(n)) {
        ctx.addIssue({ code: "custom", message: msg });
        return z.NEVER;
      }
      return n;
    });

const schema = z.object({
  type: z.enum(METRIC_KEYS as [string, ...string[]], { error: "Elegí qué querés registrar" }),
  value: num("Ingresá un número (p. ej. 72,5)").refine((v) => v !== null, "Ingresá el valor"),
  value2: num("Ingresá un número"),
  // "2026-12-29T08:30" en hora argentina.
  measuredAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Elegí fecha y hora")
    .transform((v) => new Date(`${v}:00-03:00`)),
  note: optText(200),
});

export const addMetricAction = withFormErrors("addMetricAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return FORBIDDEN;
  const parsed = schema.safeParse({ type: formData.get("type"), value: formData.get("value") ?? undefined, value2: formData.get("value2") ?? undefined, measuredAt: formData.get("measuredAt"), note: formData.get("note") ?? undefined });
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values: safeValues(formData) };
  const d = parsed.data;
  const r = await addMetric(ctx.patientId, ctx.user.id, { type: d.type as "WEIGHT", value: d.value!, value2: d.value2, measuredAt: d.measuredAt, note: d.note }, await requestContext());
  if (!r.ok) return { status: "error", values: safeValues(formData), ...(r.field ? { fieldErrors: { [r.field]: [r.error] } } : { message: r.error }) };
  revalidatePath("/patient", "layout");
  return { status: "success", message: "Medición guardada.", values: { type: d.type } };
});

export async function deleteMetricAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return;
  const id = formData.get("id");
  if (typeof id !== "string" || id.length > 64) return;
  await deleteMetric(ctx.patientId, ctx.user.id, id, await requestContext());
  revalidatePath("/patient", "layout");
}
