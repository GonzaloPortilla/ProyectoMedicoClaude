"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { addMetricAction } from "@/features/metrics/actions";
import { MANUAL_LABEL, METRIC_KEYS, METRICS, type MetricKey } from "@/features/metrics/config";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { SelectField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

function nowLocal() {
  const d = new Date(Date.now() - 3 * 3600_000);
  return d.toISOString().slice(0, 16);
}

export function MetricForm({ initialType }: { initialType?: MetricKey }) {
  const [state, action] = useActionState(addMetricAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const v = state.values ?? {};
  const [type, setType] = useState<MetricKey>((v.type as MetricKey) ?? initialType ?? "WEIGHT");
  const def = METRICS[type];
  // Tras guardar, el formulario se vacía (nueva "key") para la siguiente medición.
  const [formKey, setFormKey] = useState(0);
  const last = useRef(state);
  useEffect(() => {
    if (state !== last.current && state.status === "success") setFormKey((k) => k + 1);
    last.current = state;
  }, [state]);
  return (
    <form action={action} key={formKey} className="space-y-4" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      {state.status === "success" ? <Alert tone="success">{state.message}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Qué registrás" name="type" value={type} onChange={(ev) => setType(ev.target.value as MetricKey)} error={e.type}>
          {METRIC_KEYS.map((k) => (
            <option key={k} value={k}>
              {METRICS[k].label} ({METRICS[k].unit})
            </option>
          ))}
        </SelectField>
        <TextField label="Fecha y hora" name="measuredAt" type="datetime-local" max={nowLocal()} defaultValue={state.status === "error" ? v.measuredAt : nowLocal()} error={e.measuredAt} />
        <TextField label={`${def.firstLabel ?? "Valor"} (${def.unit})`} name="value" inputMode="decimal" defaultValue={state.status === "error" ? v.value : ""} error={e.value} autoComplete="off" />
        {def.second ? <TextField label={`${def.second.label} (${def.unit})`} name="value2" inputMode="decimal" defaultValue={state.status === "error" ? v.value2 : ""} error={e.value2} autoComplete="off" /> : null}
        <TextField label="Nota" name="note" defaultValue={state.status === "error" ? v.note : ""} error={e.note} maxLength={200} optional placeholder="Ej.: en ayunas, después de caminar" autoComplete="off" className={def.second ? "sm:col-span-2" : ""} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-muted">Se guarda como «{MANUAL_LABEL}». Vitalia no interpreta estos valores.</p>
        <SubmitButton pendingLabel="Guardando…">Guardar medición</SubmitButton>
      </div>
    </form>
  );
}
