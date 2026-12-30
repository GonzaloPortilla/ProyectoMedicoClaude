"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withFormErrors } from "@/server/action-errors";
import { safeValues, zodFieldErrors, type FormState } from "@/lib/form";
import { authorizePatient } from "@/server/patient/context";
import { reminderSchema } from "@/features/reminders/schemas";
import { createReminder, deleteReminder, setReminderEnabled, updateReminder } from "@/server/reminders/service";
import { arDay } from "@/server/reminders/schedule";

const FORBIDDEN: FormState = { status: "error", message: "No tenés permiso para realizar esta acción." };

export const saveReminderAction = withFormErrors("saveReminderAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return FORBIDDEN;
  const get = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const parsed = reminderSchema.safeParse({
    type: get("type"),
    title: get("title"),
    note: get("note"),
    medicationId: get("medicationId"),
    eventId: get("eventId"),
    frequency: get("frequency"),
    timeOfDay: get("timeOfDay"),
    daysOfWeek: formData.getAll("daysOfWeek"),
    dayOfMonth: get("dayOfMonth"),
    startDate: get("startDate"),
    endDate: get("endDate"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values: safeValues(formData) };
  const d = parsed.data;
  const input = {
    type: d.type,
    title: d.title ?? "",
    note: d.note,
    medicationId: d.type === "MEDICATION" ? d.medicationId : null,
    eventId: d.type === "MEDICATION" ? null : d.eventId,
    frequency: d.frequency,
    timeOfDay: d.timeOfDay,
    daysOfWeek: d.frequency === "WEEKLY" ? [...new Set(d.daysOfWeek)].sort() : [],
    dayOfMonth: d.frequency === "MONTHLY" ? d.dayOfMonth : null,
    startDate: d.startDate ?? arDay(new Date()),
    endDate: d.frequency === "ONCE" ? null : d.endDate,
  };
  const id = get("id");
  const r = id ? await updateReminder(ctx.patientId, id, input) : await createReminder(ctx.patientId, ctx.user.id, input);
  if (!r.ok) return { status: "error", values: safeValues(formData), ...(r.field ? { fieldErrors: { [r.field]: [r.error] } } : { message: r.error }) };
  revalidatePath("/patient", "layout");
  redirect("/patient/reminders?saved=1");
});

export async function toggleReminderAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return;
  const id = formData.get("id");
  if (typeof id !== "string" || id.length > 64) return;
  await setReminderEnabled(ctx.patientId, id, formData.get("enabled") === "1");
  revalidatePath("/patient/reminders");
}

export async function deleteReminderAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return;
  const id = formData.get("id");
  if (typeof id !== "string" || id.length > 64) return;
  await deleteReminder(ctx.patientId, id);
  revalidatePath("/patient/reminders");
}
