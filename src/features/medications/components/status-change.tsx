"use client";

import { useActionState } from "react";
import { changeMedicationStatusAction } from "@/features/medications/actions";
import { MEDICATION_STATUS_LABELS, type MedicationStatusKey } from "@/features/medications/format";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { SelectField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

/** Registrar lo que pasó con el tratamiento (no es una recomendación de la app). */
export function StatusChange({ id, current }: { id: string; current: MedicationStatusKey }) {
  const [state, action] = useActionState(changeMedicationStatusAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const options = (Object.keys(MEDICATION_STATUS_LABELS) as MedicationStatusKey[]).filter((s) => s !== current);
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-[13px] font-medium text-brand-700 hover:text-brand-900">Registrar un cambio de estado</summary>
      <form action={action} className="mt-3 grid gap-3 rounded-xl bg-canvas/70 p-3 ring-1 ring-line ring-inset sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <input type="hidden" name="id" value={id} />
        <SelectField label="Nuevo estado" name="status" id={`status-${id}`} defaultValue={options[0]} error={e.status}>
          {options.map((s) => (
            <option key={s} value={s}>
              {MEDICATION_STATUS_LABELS[s]}
            </option>
          ))}
        </SelectField>
        <TextField label="Fecha" name="endedOn" id={`ended-${id}`} type="date" max={new Date().toISOString().slice(0, 10)} error={e.endedOn} optional hint="Si la finalizaste o suspendiste." />
        <SubmitButton size="sm" pendingLabel="Guardando…">
          Guardar
        </SubmitButton>
        {state.status === "error" && state.message ? <Alert tone="error" className="sm:col-span-3">{state.message}</Alert> : null}
        {state.status === "success" ? <p className="text-[13px] text-brand-700 sm:col-span-3">{state.message}</p> : null}
        <p className="text-[12px] text-muted sm:col-span-3">Registrá sólo lo que decidiste con tu médico. Vitalia no indica cuándo empezar, cambiar o dejar un tratamiento.</p>
      </form>
    </details>
  );
}
