"use client";

import { useActionState } from "react";
import { createDependentAction, decideLinkAction, inviteResponsibleAction, updateDependentBasicsAction } from "@/features/family/actions";
import { EVIDENCE_TYPES, RELATIONSHIP_LABELS } from "@/features/family/labels";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

const SEX_OPTIONS = [
  ["", "Prefiero no indicarlo"],
  ["FEMALE", "Femenino"],
  ["MALE", "Masculino"],
  ["OTHER", "Otro"],
] as const;

export function DependentForm() {
  const [state, action] = useActionState(createDependentAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const v = state.status === "error" ? (state.values ?? {}) : {};
  return (
    <form action={action} className="space-y-5" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Nombre" name="firstName" defaultValue={v.firstName} error={e.firstName} maxLength={100} autoComplete="off" />
        <TextField label="Apellido" name="lastName" defaultValue={v.lastName} error={e.lastName} maxLength={100} autoComplete="off" />
        <TextField label="Fecha de nacimiento" name="dateOfBirth" type="date" defaultValue={v.dateOfBirth} error={e.dateOfBirth} optional />
        <SelectField label="Sexo" name="sex" defaultValue={v.sex ?? ""} error={e.sex}>
          {SEX_OPTIONS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </SelectField>
        <SelectField label="¿Qué vínculo tenés con esta persona?" name="relationship" defaultValue={v.relationship ?? "PARENT"} error={e.relationship}>
          {Object.entries(RELATIONSHIP_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </SelectField>
        <SelectField label="Documentación que podés presentar" name="evidenceType" defaultValue={v.evidenceType ?? ""} error={e.evidenceType}>
          <option value="">Todavía no la tengo</option>
          {EVIDENCE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </SelectField>
        <TextAreaField label="Nota para la verificación" name="note" defaultValue={v.note} error={e.note} maxLength={300} optional className="sm:col-span-2" hint="No escribas datos de salud acá." />
      </div>
      <label className="flex items-start gap-2 rounded-xl bg-canvas/70 p-4 text-sm ring-1 ring-line ring-inset">
        <input type="checkbox" name="declaration" className="mt-0.5 size-4 accent-brand-600" />
        <span>
          Declaro que soy responsable legal o estoy autorizado/a a gestionar la información de salud de esta persona. Entiendo que el vínculo queda <strong>pendiente</strong> hasta que se verifique y que no tendré acceso mientras tanto.
          {e.declaration ? <span className="mt-1 block text-red-700">{e.declaration[0]}</span> : null}
        </span>
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <ButtonLink href="/patient/family" variant="ghost">
          Cancelar
        </ButtonLink>
        <SubmitButton pendingLabel="Enviando…">Solicitar vínculo</SubmitButton>
      </div>
    </form>
  );
}

export function InviteForm({ own, personName }: { own: boolean; personName: string }) {
  const [state, action] = useActionState(inviteResponsibleAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const v = state.status === "error" ? (state.values ?? {}) : {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      {state.status === "success" ? <Alert tone="success">{state.message}</Alert> : null}
      <p className="text-sm text-ink-soft">
        {own
          ? `Autorizás a otra cuenta a acompañar tu información. Vos elegís qué puede hacer y podés revocarlo cuando quieras.`
          : `Proponés a otra persona como responsable de ${personName}. Queda pendiente hasta que se verifique la documentación.`}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Email de su cuenta en Vitalia" name="email" type="email" defaultValue={v.email} error={e.email} autoComplete="off" />
        <SelectField label="Vínculo" name="relationship" defaultValue={v.relationship ?? (own ? "CHILD" : "PARENT")} error={e.relationship}>
          {Object.entries(RELATIONSHIP_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </SelectField>
        {own ? null : (
          <SelectField label="Documentación" name="evidenceType" defaultValue={v.evidenceType ?? ""} error={e.evidenceType}>
            <option value="">Todavía no la tengo</option>
            {EVIDENCE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </SelectField>
        )}
      </div>
      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1 font-medium text-ink">Puede…</legend>
        <label className="flex items-center gap-2 text-ink-soft">
          <input type="checkbox" checked disabled className="size-4" /> Ver la información (siempre incluido)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="canEdit" defaultChecked={v.canEdit === "on"} className="size-4 accent-brand-600" /> Cargar y editar
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="canShare" defaultChecked={v.canShare === "on"} className="size-4 accent-brand-600" /> Compartir con médicos (códigos, enlaces, QR)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="canManage" defaultChecked={v.canManage === "on"} className="size-4 accent-brand-600" /> Gestionar responsables y exportar
        </label>
      </fieldset>
      <div className="flex justify-end">
        <SubmitButton pendingLabel="Enviando…">Enviar invitación</SubmitButton>
      </div>
    </form>
  );
}

export function BasicsForm({ defaults }: { defaults: { firstName: string; lastName: string; dateOfBirth: string; sex: string } }) {
  const [state, action] = useActionState(updateDependentBasicsAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      {state.status === "success" ? <Alert tone="success">{state.message}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Nombre" name="firstName" defaultValue={defaults.firstName} error={e.firstName} maxLength={100} />
        <TextField label="Apellido" name="lastName" defaultValue={defaults.lastName} error={e.lastName} maxLength={100} />
        <TextField label="Fecha de nacimiento" name="dateOfBirth" type="date" defaultValue={defaults.dateOfBirth} error={e.dateOfBirth} optional />
        <SelectField label="Sexo" name="sex" defaultValue={defaults.sex} error={e.sex}>
          {SEX_OPTIONS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="flex justify-end">
        <SubmitButton pendingLabel="Guardando…">Guardar</SubmitButton>
      </div>
    </form>
  );
}

export function DecideLinkForm({ linkId }: { linkId: string }) {
  const [state, action] = useActionState(decideLinkAction, initialFormState);
  const e = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  if (state.status === "success") return <Alert tone="success">{state.message}</Alert>;
  return (
    <form action={action} className="space-y-3" noValidate>
      {state.status === "error" && state.message ? <Alert tone="error">{state.message}</Alert> : null}
      <input type="hidden" name="linkId" value={linkId} />
      <TextField label="Motivo (obligatorio para rechazar)" name="reason" error={e.reason} maxLength={300} optional />
      <div className="flex flex-wrap justify-end gap-2">
        <SubmitButton name="decision" value="reject" variant="secondary" pendingLabel="…">
          Rechazar
        </SubmitButton>
        <SubmitButton name="decision" value="verify" pendingLabel="…">
          Verificar vínculo
        </SubmitButton>
      </div>
    </form>
  );
}
