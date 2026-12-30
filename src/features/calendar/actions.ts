"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withFormErrors } from "@/server/action-errors";
import { safeValues, zodFieldErrors, type FormState } from "@/lib/form";
import { authorizePatient } from "@/server/patient/context";
import { eventSchema } from "@/features/calendar/schemas";
import { createEvent, deleteEvent } from "@/server/calendar/service";

const FORBIDDEN: FormState = { status: "error", message: "No tenés permiso para realizar esta acción." };

export const createEventAction = withFormErrors("createEventAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return FORBIDDEN;
  const get = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const parsed = eventSchema.safeParse({
    type: get("type"),
    title: get("title"),
    precision: get("precision") ?? "DAY",
    date: get("date"),
    month: get("month"),
    time: get("time"),
    professionalName: get("professionalName"),
    institution: get("institution"),
    notes: get("notes"),
    remind: formData.get("remind") === "on",
    remindAt: get("remindAt"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values: safeValues(formData) };
  const d = parsed.data;
  const r = await createEvent(ctx.patientId, ctx.user.id, { type: d.type, title: d.title, date: d.date, time: d.time, precision: d.precision, professionalName: d.professionalName, institution: d.institution, notes: d.notes, remindAt: d.remindAt });
  if (!r.ok) return { status: "error", values: safeValues(formData), ...(r.field ? { fieldErrors: { [r.field]: [r.error] } } : { message: r.error }) };
  revalidatePath("/patient", "layout");
  redirect("/patient/calendar?saved=1");
});

export async function deleteEventAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return;
  const id = formData.get("id");
  if (typeof id !== "string" || id.length > 64) return;
  await deleteEvent(ctx.patientId, id);
  revalidatePath("/patient/calendar");
}
