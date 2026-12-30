"use client";

import { Plus, X } from "lucide-react";
import { useActionState, useState } from "react";
import { saveMedicationAction } from "@/features/medications/actions";
import { DOSE_UNITS, MEDICATION_STATUS_LABELS } from "@/features/medications/format";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

export type MedicationDefaults = {
  id?: string;
  name?: string;
  activeIngredient?: string;
  doseAmount?: string;
  doseUnit?: string;
  frequency?: string;
  scheduleTimes?: string[];
  startedOn?: string;
  endedOn?: string;
  status?: string;
  professionalName?: string;
  institution?: string;
  reason?: string;
  sourceRecordId?: string;
  notes?: string;
};

/** Alta y edición de una medicación: sólo registra lo indicado; nunca sugiere dosis ni cambios. */
export function MedicationForm({ defaults = {}, records }: { defaults?: MedicationDefaults; records: { id: string; label: string }[] }) {
  const [state, action] = useActionState(saveMedicationAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const v = state.status === "error" ? (state.values ?? {}) : {};
  const val = (k: keyof MedicationDefaults) => (v[k] ?? (defaults[k] as string | undefined) ?? "") as string;
  const [times, setTimes] = useState<string[]>(defaults.scheduleTimes?.length ? defaults.scheduleTimes : []);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <form action={action} className="space-y-6" noValidate>
      {defaults.id ? <input type="hidden" name="id" value={defaults.id} /> : null}
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold text-ink">Medicamento</legend>
        <TextField label="Nombre comercial" name="name" defaultValue={val("name")} error={e.name} placeholder="Ej.: Lotrial" maxLength={120} autoComplete="off" />
        <TextField label="Principio activo" name="activeIngredient" defaultValue={val("activeIngredient")} error={e.activeIngredient} placeholder="Ej.: Enalapril" maxLength={120} optional autoComplete="off" />
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <TextField label="Dosis" name="doseAmount" inputMode="decimal" defaultValue={val("doseAmount")} error={e.doseAmount} placeholder="Ej.: 10" optional autoComplete="off" />
          <SelectField label="Unidad" name="doseUnit" defaultValue={val("doseUnit")} error={e.doseUnit} className="min-w-36">
            <option value="">—</option>
            {DOSE_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField label="Frecuencia" name="frequency" defaultValue={val("frequency")} error={e.frequency} placeholder="Ej.: Cada 12 horas" maxLength={120} optional autoComplete="off" hint="Tal como te la indicaron." />
        <div className="sm:col-span-2">
          <p className="text-sm font-medium text-ink">
            Horarios <span className="font-normal text-muted">(opcional)</span>
          </p>
          <p className="mb-2 text-[13px] text-muted">Sirven para mostrarlos y para tus recordatorios. Vitalia no calcula ni cambia horarios.</p>
          <div className="flex flex-wrap items-center gap-2">
            {times.map((t, i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded-lg bg-canvas px-2 py-1 ring-1 ring-line ring-inset">
                <input
                  type="time"
                  name="scheduleTimes"
                  aria-label={`Horario ${i + 1}`}
                  value={t}
                  onChange={(ev) => setTimes((xs) => xs.map((x, j) => (j === i ? ev.target.value : x)))}
                  className="bg-transparent text-sm text-ink outline-none"
                />
                <button type="button" aria-label={`Quitar horario ${i + 1}`} onClick={() => setTimes((xs) => xs.filter((_, j) => j !== i))} className="rounded p-0.5 text-muted hover:text-ink">
                  <X className="size-3.5" />
                </button>
              </span>
            ))}
            {times.length < 8 ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setTimes((xs) => [...xs, "09:00"])}>
                <Plus className="size-4" /> Agregar horario
              </Button>
            ) : null}
          </div>
          {e.scheduleTimes ? <p className="mt-1 text-[13px] text-red-700">{e.scheduleTimes[0]}</p> : null}
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-3 text-sm font-semibold text-ink">Tratamiento</legend>
        <SelectField label="Estado" name="status" defaultValue={val("status") || "ACTIVE"} error={e.status}>
          {Object.entries(MEDICATION_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField label="Fecha de inicio" name="startedOn" type="date" max={today} defaultValue={val("startedOn")} error={e.startedOn} optional />
        <TextField label="Fecha de finalización" name="endedOn" type="date" defaultValue={val("endedOn")} error={e.endedOn} optional hint="Si es actual, la fecha prevista." />
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold text-ink">Indicación</legend>
        <TextField label="Profesional que la indicó" name="professionalName" defaultValue={val("professionalName")} error={e.professionalName} maxLength={120} optional autoComplete="off" />
        <TextField label="Institución" name="institution" defaultValue={val("institution")} error={e.institution} maxLength={120} optional autoComplete="off" />
        <TextField label="Motivo" name="reason" defaultValue={val("reason")} error={e.reason} placeholder="Ej.: Presión arterial" maxLength={200} optional autoComplete="off" />
        <SelectField label="Documento fuente" name="sourceRecordId" defaultValue={val("sourceRecordId")} error={e.sourceRecordId} optional hint="Por ejemplo, la receta o el informe.">
          <option value="">Ninguno</option>
          {records.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </SelectField>
        <TextAreaField label="Notas" name="notes" defaultValue={val("notes")} error={e.notes} maxLength={500} optional className="sm:col-span-2" />
      </fieldset>

      <div className="flex flex-wrap justify-end gap-2">
        <ButtonLink href="/patient/medications" variant="ghost">
          Cancelar
        </ButtonLink>
        <SubmitButton pendingLabel="Guardando…">Guardar medicación</SubmitButton>
      </div>
    </form>
  );
}
