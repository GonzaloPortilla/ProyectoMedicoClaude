"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withFormErrors } from "@/server/action-errors";
import type { FormState } from "@/lib/form";
import { requireUser } from "@/server/auth/dal";
import { markRead, openNotification, savePreferences } from "@/server/notifications/notify";
import { redirect } from "next/navigation";

const LEADS = [15, 30, 60, 120, 240, 1440] as const;

const prefsSchema = z.object({
  inApp: z.boolean(),
  email: z.boolean(),
  push: z.boolean(),
  reminders: z.boolean(),
  accessAlerts: z.boolean(),
  processingAlerts: z.boolean(),
  accessExpiryLeadMinutes: z.coerce.number().refine((n) => (LEADS as readonly number[]).includes(n), "Opción no válida"),
});

export const savePreferencesAction = withFormErrors("savePreferencesAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const user = await requireUser();
  const on = (k: string) => formData.get(k) === "on";
  const parsed = prefsSchema.safeParse({
    inApp: on("inApp"),
    email: on("email"),
    push: on("push"),
    reminders: on("reminders"),
    accessAlerts: on("accessAlerts"),
    processingAlerts: on("processingAlerts"),
    accessExpiryLeadMinutes: formData.get("accessExpiryLeadMinutes") ?? 60,
  });
  if (!parsed.success) return { status: "error", message: "Revisá las opciones." };
  await savePreferences(user.id, parsed.data);
  revalidatePath("/", "layout");
  return { status: "success", message: "Preferencias guardadas." };
});

export async function markNotificationsReadAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const ids = formData.getAll("id").filter((v): v is string => typeof v === "string" && v.length <= 64);
  await markRead(user.id, formData.get("all") === "1" ? "all" : ids);
  revalidatePath("/", "layout");
}

/** Abre una notificación: la marca como leída y lleva a su destino (guardado en la base, siempre interno). */
export async function openNotificationAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = formData.get("id");
  if (typeof id !== "string" || id.length > 64) return;
  const href = await openNotification(user.id, id);
  revalidatePath("/", "layout");
  if (href && href.startsWith("/") && !href.startsWith("//")) redirect(href);
}
