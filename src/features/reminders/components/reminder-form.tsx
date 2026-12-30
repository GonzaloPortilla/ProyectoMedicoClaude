"use client";

import { useActionState, useState } from "react";
import { saveReminderAction } from "@/features/reminders/actions";
import { FREQUENCY_LABELS, REMINDER_FREQUENCIES, REMINDER_TYPE_LABELS, REMINDER_TYPES, WEEKDAYS } from "@/features/reminders/schemas";
import { reminderText } from "@/features/reminders/text";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { cn } from "@/lib/utils";

export type ReminderDefaults = {
  id?: string;
  type?: string;
  title?: string;
  note?: string;
  medicationId?: string;
  eventId?: string;
  frequency?: string;
  timeOfDay?: string;
  daysOfWeek?: number[];
  dayOfMonth?: string;
  startDate?: string;
  endDate?: string;
};

type Med = { id: string; name: string; doseAmount: string | null; doseUnit: string | null; dosage: string | null; scheduleTimes: string[] };
type Ev = { id: string; title: string; type: string; when: string };

export function ReminderForm({ defaults = {}, medications, events }: { defaults?: ReminderDefaults; medications: Med[]; events: Ev[] }) {
  const [state, action] = useActionState(saveReminderAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const v = state.status === "error" ? (state.values ?? {}) : {};
  const [type, setType] = useState(v.type ?? defaults.type ?? (medications.length ? "MEDICATION" : "APPOINTMENT"));
  const [frequency, setFrequency] = useState(v.frequency ?? defaults.frequency ?? "DAILY");
  const [medId, setMedId] = useState(v.medicationId ?? defaults.medicationId ?? medications[0]?.id ?? "");
  const med = medications.find((m) => m.id === medId);
  const [time, setTime] = useState(v.timeOfDay ?? defaults.timeOfDay ?? med?.scheduleTimes[0] ?? "09:00");
  const [title, setTitle] = useState(v.title ?? defaults.title ?? "");
  const days = new Set(defaults.daysOfWeek ?? []);
  const today = new Date().toISOString().slice(0, 10);

  const preview = reminderText({
    type: type as "MEDICATION",
    title: title || "…",
    timeOfDay: time,
    medication: type === "MEDICATION" && med ? med : null,
  });

  return (
    <form action={action} className="space-y-5" noValidate>
      {defaults.id ? <input type="hidden" name="id" value={defaults.id} /> : null}
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="¿Qué querés recordar?" name="type" value={type} onChange={(ev) => setType(ev.target.value)} error={e.type} disabled={!!defaults.id}>
          {REMINDER_TYPES.map((t) => (
            <option key={t} value={t} disabled={t === "MEDICATION" && !medications.length}>
              {REMINDER_TYPE_LABELS[t]}
            </option>
          ))}
        </SelectField>
        {defaults.id ? <input type="hidden" name="type" value={type} /> : null}
        {type === "MEDICATION" ? (
          <SelectField label="Medicación" name="medicationId" value={medId} onChange={(ev) => setMedId(ev.target.value)} error={e.medicationId} hint="Sólo medicación actual.">
            {medications.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </SelectField>
        ) : (
          <TextField label="Título" name="title" value={title} onChange={(ev) => setTitle(ev.target.value)} error={e.title} placeholder="Ej.: Control cardiológico" maxLength={120} autoComplete="off" />
        )}
        {type !== "MEDICATION" && events.length ? (
          <SelectField label="Vincular con un evento de tu agenda" name="eventId" defaultValue={v.eventId ?? defaults.eventId ?? ""} optional>
            <option value="">Ninguno</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title} — {ev.when}
              </option>
            ))}
          </SelectField>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField label="Frecuencia" name="frequency" value={frequency} onChange={(ev) => setFrequency(ev.target.value)} error={e.frequency}>
          {REMINDER_FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {FREQUENCY_LABELS[f]}
            </option>
          ))}
        </SelectField>
        <TextField label="Horario" name="timeOfDay" type="time" value={time} onChange={(ev) => setTime(ev.target.value)} error={e.timeOfDay} />
        {frequency === "MONTHLY" ? <TextField label="Día del mes" name="dayOfMonth" type="number" min={1} max={31} defaultValue={v.dayOfMonth ?? defaults.dayOfMonth ?? ""} error={e.dayOfMonth} optional hint="Si el mes es más corto, el último día." /> : null}
      </div>

      {frequency === "WEEKLY" ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">Días</legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d, i) => (
              <label key={d} className={cn("cursor-pointer rounded-lg px-3 py-1.5 text-sm ring-1 ring-line ring-inset has-checked:bg-brand-600 has-checked:text-white has-checked:ring-brand-600")}>
                <input type="checkbox" name="daysOfWeek" value={i} defaultChecked={days.has(i)} className="sr-only" />
                {d}
              </label>
            ))}
          </div>
          {e.daysOfWeek ? <p className="mt-1 text-[13px] text-red-700">{e.daysOfWeek[0]}</p> : null}
        </fieldset>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label={frequency === "ONCE" ? "Fecha" : "Desde"} name="startDate" type="date" min={defaults.id ? undefined : today} defaultValue={v.startDate ?? defaults.startDate ?? today} error={e.startDate} />
        {frequency !== "ONCE" ? <TextField label="Hasta" name="endDate" type="date" defaultValue={v.endDate ?? defaults.endDate ?? ""} error={e.endDate} optional /> : null}
        <TextField label="Nota" name="note" defaultValue={v.note ?? defaults.note ?? ""} error={e.note} maxLength={300} optional className="sm:col-span-2" placeholder="Ej.: Llevar los estudios" autoComplete="off" />
      </div>

      <div className="rounded-xl bg-brand-50/60 px-4 py-3 text-sm ring-1 ring-brand-100 ring-inset">
        <p className="text-[12px] font-medium tracking-wide text-brand-800 uppercase">Así se va a ver el aviso</p>
        <p className="mt-1 font-medium text-ink">{preview}</p>
        <p className="mt-1 text-[12px] text-muted">Los recordatorios repiten lo que cargaste. Vitalia nunca sugiere tomar otra dosis, cambiar ni dejar un tratamiento.</p>
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <ButtonLink href="/patient/reminders" variant="ghost">
          Cancelar
        </ButtonLink>
        <SubmitButton pendingLabel="Guardando…">Guardar recordatorio</SubmitButton>
      </div>
    </form>
  );
}
