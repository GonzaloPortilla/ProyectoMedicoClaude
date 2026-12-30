"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withFormErrors } from "@/server/action-errors";
import { safeValues, zodFieldErrors, type FormState } from "@/lib/form";
import { authorizePatient } from "@/server/patient/context";
import { requestContext } from "@/server/audit/request";
import { medicationSchema, statusChangeSchema } from "@/features/medications/schemas";
import { changeMedicationStatus, createMedication, deleteMedication, updateMedication } from "@/server/medical/medications";

const FORBIDDEN: FormState = { status: "error", message: "No tenés permiso para realizar esta acción." };

function parse(formData: FormData) {
  const get = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v : undefined;
  };
  return medicationSchema.safeParse({
    name: get("name"),
    activeIngredient: get("activeIngredient"),
    doseAmount: get("doseAmount"),
    doseUnit: get("doseUnit"),
    frequency: get("frequency"),
    scheduleTimes: formData.getAll("scheduleTimes").filter((v): v is string => typeof v === "string" && v !== ""),
    startedOn: get("startedOn"),
    endedOn: get("endedOn"),
    status: get("status") ?? "ACTIVE",
    professionalName: get("professionalName"),
    institution: get("institution"),
    reason: get("reason"),
    sourceRecordId: get("sourceRecordId"),
    notes: get("notes"),
  });
}

export const saveMedicationAction = withFormErrors("saveMedicationAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return FORBIDDEN;
  const parsed = parse(formData);
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values: safeValues(formData) };
  const id = formData.get("id");
  const audit = await requestContext();
  const result = typeof id === "string" && id ? await updateMedication(ctx.patientId, ctx.user.id, id, parsed.data, audit) : await createMedication(ctx.patientId, ctx.user.id, parsed.data, audit);
  if (!result.ok) return { status: "error", values: safeValues(formData), ...(result.field ? { fieldErrors: { [result.field]: [result.error] } } : { message: result.error }) };
  revalidatePath("/patient", "layout");
  redirect("/patient/medications?saved=1");
});

export const changeMedicationStatusAction = withFormErrors("changeMedicationStatusAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return FORBIDDEN;
  const parsed = statusChangeSchema.safeParse({ id: formData.get("id"), status: formData.get("status"), endedOn: formData.get("endedOn") ?? undefined });
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error) };
  const r = await changeMedicationStatus(ctx.patientId, ctx.user.id, parsed.data.id, parsed.data.status, parsed.data.endedOn, await requestContext());
  if (!r.ok) return { status: "error", ...(r.field ? { fieldErrors: { [r.field]: [r.error] } } : { message: r.error }) };
  revalidatePath("/patient", "layout");
  return { status: "success", message: "Estado actualizado." };
});

export async function deleteMedicationAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return;
  const id = formData.get("id");
  if (typeof id !== "string" || id.length > 64) return;
  await deleteMedication(ctx.patientId, ctx.user.id, id, await requestContext());
  revalidatePath("/patient", "layout");
  redirect("/patient/medications");
}
