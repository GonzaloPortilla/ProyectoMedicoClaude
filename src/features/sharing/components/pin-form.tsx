"use client";

import { LockKeyhole } from "lucide-react";
import { useActionState } from "react";
import { verifySharePinAction, type PinState } from "@/features/sharing/actions";
import { Alert } from "@/components/ui/alert";
import { SubmitButton } from "@/components/ui/submit-button";

export function PinForm({ token }: { token: string }) {
  const [state, action] = useActionState(verifySharePinAction, {} as PinState);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <label htmlFor="pin" className="block text-[13px] font-medium text-ink-soft">
        PIN que te dio el paciente
      </label>
      <input
        id="pin"
        name="pin"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={8}
        required
        autoFocus
        className="block h-12 w-full rounded-xl border border-line-strong bg-surface px-4 text-center font-mono text-2xl tracking-[0.4em] shadow-card focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none"
      />
      <SubmitButton className="w-full" pendingLabel="Verificando…">
        <LockKeyhole className="size-4" /> Ver la información
      </SubmitButton>
    </form>
  );
}
