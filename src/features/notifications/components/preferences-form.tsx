"use client";

import { useActionState } from "react";
import { savePreferencesAction } from "@/features/notifications/actions";
import { initialFormState } from "@/lib/form";
import { Alert } from "@/components/ui/alert";
import { SelectField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";

type Prefs = { inApp: boolean; email: boolean; push: boolean; reminders: boolean; accessAlerts: boolean; processingAlerts: boolean; accessExpiryLeadMinutes: number };

function Check({ name, label, hint, defaultChecked, disabled }: { name: string; label: string; hint?: string; defaultChecked: boolean; disabled?: boolean }) {
  return (
    <label className={`flex items-start gap-3 py-3 ${disabled ? "opacity-60" : "cursor-pointer"}`}>
      <input type="checkbox" name={name} defaultChecked={defaultChecked} disabled={disabled} className="mt-0.5 size-4 accent-brand-600" />
      <span>
        <span className="block text-sm font-medium text-ink">{label}</span>
        {hint ? <span className="block text-[13px] text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

export function PreferencesForm({ prefs, isPatient }: { prefs: Prefs; isPatient: boolean }) {
  const [state, action] = useActionState(savePreferencesAction, initialFormState);
  return (
    <form action={action} className="space-y-6">
      {state.status === "success" ? <Alert tone="success">{state.message}</Alert> : null}
      {state.status === "error" ? <Alert tone="error">{state.message}</Alert> : null}
      <fieldset>
        <legend className="text-sm font-semibold text-ink">Canales</legend>
        <div className="divide-y divide-line">
          <Check name="inApp" label="Notificaciones dentro de Vitalia" hint="Aparecen en la campana y en «Notificaciones»." defaultChecked={prefs.inApp} />
          <Check name="email" label="Email" hint="Un aviso breve y sin datos de salud («Tenés una notificación nueva»), como máximo 5 por día. Desactivado por defecto." defaultChecked={prefs.email} />
          <Check name="push" label="Notificaciones push (próximamente)" hint="Todavía no se envían. Podés dejar indicada tu preferencia." defaultChecked={prefs.push} />
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-semibold text-ink">Qué avisos recibir</legend>
        <div className="divide-y divide-line">
          {isPatient ? <Check name="reminders" label="Recordatorios" hint="Los que configuraste vos (medicamentos, turnos, estudios, controles)." defaultChecked={prefs.reminders} /> : <input type="hidden" name="reminders" value={prefs.reminders ? "on" : ""} />}
          <Check name="accessAlerts" label="Accesos" hint="Solicitudes de médicos y accesos que están por vencer." defaultChecked={prefs.accessAlerts} />
          {isPatient ? <Check name="processingAlerts" label="Procesamiento de estudios" hint="Cuando un estudio o una importación termina de procesarse." defaultChecked={prefs.processingAlerts} /> : <input type="hidden" name="processingAlerts" value={prefs.processingAlerts ? "on" : ""} />}
        </div>
      </fieldset>
      {isPatient ? (
        <SelectField label="Avisarme que un acceso vence" name="accessExpiryLeadMinutes" defaultValue={String(prefs.accessExpiryLeadMinutes)} className="max-w-xs">
          <option value="15">15 minutos antes</option>
          <option value="30">30 minutos antes</option>
          <option value="60">1 hora antes</option>
          <option value="120">2 horas antes</option>
          <option value="240">4 horas antes</option>
          <option value="1440">1 día antes</option>
        </SelectField>
      ) : (
        <input type="hidden" name="accessExpiryLeadMinutes" value={prefs.accessExpiryLeadMinutes} />
      )}
      <div className="flex justify-end">
        <SubmitButton pendingLabel="Guardando…">Guardar preferencias</SubmitButton>
      </div>
    </form>
  );
}
