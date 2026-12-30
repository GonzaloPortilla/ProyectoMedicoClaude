"use client";

import { useActionState } from "react";
import { createOrganizationAction } from "@/features/admin/actions";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { SelectField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

export function OrganizationForm({ types }: { types: [string, string][] }) {
  const [state, action] = useActionState(createOrganizationAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      {state.status === "success" ? <Alert tone="success">{state.message}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label="Nombre" name="name" error={e.name} maxLength={150} className="sm:col-span-2" autoComplete="off" />
        <SelectField label="Tipo" name="type" defaultValue="LABORATORY" error={e.type}>
          {types.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </SelectField>
        <TextField label="Ciudad" name="city" error={e.city} maxLength={100} optional />
        <TextField label="Provincia" name="province" error={e.province} maxLength={100} optional />
        <TextField label="CUIT" name="taxId" error={e.taxId} maxLength={20} optional />
        <TextField label="Sitio web" name="website" error={e.website} maxLength={200} optional className="sm:col-span-3" />
      </div>
      <div className="flex justify-end">
        <SubmitButton pendingLabel="Guardando…">Agregar al catálogo</SubmitButton>
      </div>
    </form>
  );
}
