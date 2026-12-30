"use client";

import { useActionState, useState } from "react";
import { createEventAction } from "@/features/calendar/actions";
import { EVENT_TYPE_LABELS } from "@/features/calendar/schemas";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

export function EventForm({ initialType }: { initialType?: string }) {
  const [state, action] = useActionState(createEventAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const v = state.status === "error" ? (state.values ?? {}) : {};
  const [type, setType] = useState(v.type ?? initialType ?? "APPOINTMENT");
  const [precision, setPrecision] = useState(v.precision ?? (type === "CHECKUP" ? "MONTH" : "DAY"));
  const [remind, setRemind] = useState(v.remind === "on");
  return (
    <form action={action} className="space-y-5" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Tipo" name="type" value={type} onChange={(ev) => setType(ev.target.value)} error={e.type}>
          {Object.entries(EVENT_TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField label="Título" name="title" defaultValue={v.title} error={e.title} placeholder={type === "CHECKUP" ? "Ej.: Control cardiológico" : type === "STUDY" ? "Ej.: Ecografía abdominal" : "Ej.: Consulta con clínica médica"} maxLength={120} autoComplete="off" />
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink">¿Cuándo?</legend>
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="precision" value="DAY" checked={precision === "DAY"} onChange={() => setPrecision("DAY")} className="accent-brand-600" /> Fecha exacta
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="precision" value="MONTH" checked={precision === "MONTH"} onChange={() => setPrecision("MONTH")} className="accent-brand-600" /> Sólo el mes (p. ej. «febrero 2027»)
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {precision === "DAY" ? (
            <>
              <TextField label="Fecha" name="date" type="date" defaultValue={v.date} error={e.date} />
              <TextField label="Hora" name="time" type="time" defaultValue={v.time} error={e.time} optional />
            </>
          ) : (
            <TextField label="Mes" name="month" type="month" defaultValue={v.month} error={e.month} />
          )}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Profesional" name="professionalName" defaultValue={v.professionalName} error={e.professionalName} maxLength={120} optional autoComplete="off" />
        <TextField label="Institución" name="institution" defaultValue={v.institution} error={e.institution} maxLength={120} optional autoComplete="off" />
        <TextAreaField label="Notas" name="notes" defaultValue={v.notes} error={e.notes} maxLength={300} optional className="sm:col-span-2" placeholder="Ej.: llevar los análisis anteriores" />
      </div>
      <div className="rounded-xl bg-canvas/70 p-4 ring-1 ring-line ring-inset">
        <label className="flex items-center gap-2 text-sm font-medium text-ink">
          <input type="checkbox" name="remind" checked={remind} onChange={(ev) => setRemind(ev.target.checked)} className="size-4 accent-brand-600" />
          {precision === "DAY" ? "Avisarme el día anterior" : "Avisarme al comenzar ese mes"}
        </label>
        {remind ? (
          <div className="mt-3 max-w-xs">
            <TextField label="Hora del aviso" name="remindAt" type="time" defaultValue={v.remindAt ?? "09:00"} error={e.remindAt} />
          </div>
        ) : null}
      </div>
      <p className="text-[12px] text-muted">Registrá lo que acordaste con tu médico. Vitalia no sugiere cuándo hacer controles ni reserva turnos.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <ButtonLink href="/patient/calendar" variant="ghost">
          Cancelar
        </ButtonLink>
        <SubmitButton pendingLabel="Guardando…">Guardar</SubmitButton>
      </div>
    </form>
  );
}
