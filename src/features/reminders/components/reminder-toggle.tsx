"use client";

import { useFormStatus } from "react-dom";
import { toggleReminderAction } from "@/features/reminders/actions";
import { cn } from "@/lib/utils";

function Switch({ enabled, label }: { enabled: boolean; label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      role="switch"
      aria-checked={enabled}
      aria-label={label}
      disabled={pending}
      className={cn("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60", enabled ? "bg-brand-600" : "bg-line-strong")}
    >
      <span className={cn("inline-block size-5 rounded-full bg-white shadow transition-transform", enabled ? "translate-x-5.5" : "translate-x-0.5")} />
    </button>
  );
}

/** Activar / desactivar un recordatorio. */
export function ReminderToggle({ id, enabled, label }: { id: string; enabled: boolean; label: string }) {
  return (
    <form action={toggleReminderAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="enabled" value={enabled ? "0" : "1"} />
      <Switch enabled={enabled} label={`${enabled ? "Desactivar" : "Activar"} ${label}`} />
    </form>
  );
}
