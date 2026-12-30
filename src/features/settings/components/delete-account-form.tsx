"use client";

import { useActionState } from "react";
import { requestAccountDeletionAction } from "@/features/settings/actions";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { TextField } from "@/components/ui/field";
import { PasswordField } from "@/components/ui/password-field";
import { SubmitButton } from "@/components/ui/submit-button";

export function DeleteAccountForm() {
  const [state, action] = useActionState(requestAccountDeletionAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <PasswordField label="Tu contraseña" name="password" error={e.password} autoComplete="current-password" />
        <TextField label="Escribí ELIMINAR para confirmar" name="confirm" error={e.confirm} autoComplete="off" />
      </div>
      <div className="flex justify-end">
        <SubmitButton variant="danger" pendingLabel="Procesando…">
          Solicitar eliminación
        </SubmitButton>
      </div>
    </form>
  );
}
