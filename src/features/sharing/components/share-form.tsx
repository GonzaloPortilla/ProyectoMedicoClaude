"use client";

import Link from "next/link";
import { Check, Copy, KeyRound, ShieldCheck } from "lucide-react";
import { useActionState, useState } from "react";
import { createShareLinkAction, type CreateShareState } from "@/features/sharing/actions";
import { CheckRow } from "@/features/access/components/approve-form";
import { HEALTH_SECTIONS, SENSITIVE_CATEGORIES } from "@/features/access/resources";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { cn } from "@/lib/utils";

const DURATIONS = [
  { value: "30m", label: "30 minutos" },
  { value: "1h", label: "1 hora" },
  { value: "2h", label: "2 horas" },
  { value: "24h", label: "24 horas" },
  { value: "7d", label: "7 días" },
  { value: "custom", label: "Personalizada" },
];

const untilFmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Argentina/Buenos_Aires" });

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          /* sin permiso de portapapeles: el usuario puede copiar a mano */
        }
      }}
      className={buttonClasses({ variant: "secondary", size: "sm", className: "shrink-0" })}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {done ? "Copiado" : "Copiar"}
    </button>
  );
}

/** Resultado de un acceso creado: enlace, QR y PIN (el PIN generado se muestra una sola vez). */
export function ShareResult({ url, qr, pin, expiresAt }: { url: string; qr: string; pin: string | null; expiresAt: string }) {
  return (
    <div className="space-y-5">
      <Alert tone="success">Acceso creado. Compartí el enlace o mostrá el QR al profesional.</Alert>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-start">
        {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el servidor como data: URL */}
        <img src={qr} alt="Código QR del acceso temporal" className="mx-auto size-[200px] rounded-xl bg-white p-2 ring-1 ring-line" />
        <div className="min-w-0 space-y-4">
          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-soft">Enlace</p>
            <div className="flex items-center gap-2">
              <input readOnly value={url} aria-label="Enlace del acceso" onFocus={(e) => e.currentTarget.select()} className="h-10 min-w-0 flex-1 truncate rounded-xl border border-line-strong bg-canvas px-3 font-mono text-xs" />
              <CopyButton text={url} />
            </div>
          </div>
          {pin ? (
            <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200/70 ring-inset">
              <p className="flex items-center gap-1.5 text-[13px] font-medium text-amber-900">
                <KeyRound className="size-4" aria-hidden /> PIN del acceso
              </p>
              <p className="mt-1 font-mono text-2xl font-semibold tracking-[0.3em] text-ink">{pin}</p>
              <p className="mt-1 text-xs text-amber-900/80">Anotalo ahora: no se vuelve a mostrar. Dáselo al profesional por otro medio (no junto con el enlace).</p>
            </div>
          ) : null}
          <p className="text-sm text-ink-soft">
            Vence el <span className="font-medium text-ink">{untilFmt.format(new Date(expiresAt))}</span>. Podés revocarlo antes desde «Accesos compartidos».
          </p>
          <p className="flex items-start gap-1.5 text-xs text-muted">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden /> El QR sólo contiene el enlace: ningún dato médico.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Link href="/patient/share" className={buttonClasses({})}>
          Ver accesos compartidos
        </Link>
        <Link href="/patient/share/new" className={buttonClasses({ variant: "ghost" })}>
          Crear otro acceso
        </Link>
      </div>
    </div>
  );
}

export function ShareForm({ categories }: { categories: { slug: string; name: string }[] }) {
  const [state, action] = useActionState(createShareLinkAction, {} as CreateShareState);
  const [duration, setDuration] = useState("2h");
  const [pinMode, setPinMode] = useState("generate");
  const e = state.fieldErrors ?? {};
  if (state.status === "success" && state.created) return <ShareResult {...state.created} />;

  return (
    <form action={action} className="space-y-6">
      {state.message ? <Alert tone="error">{state.message}</Alert> : null}
      <div className="max-w-md space-y-1.5">
        <label htmlFor="label" className="block text-[13px] font-medium text-ink-soft">
          Referencia <span className="font-normal text-muted">(opcional, sólo la ves vos)</span>
        </label>
        <input id="label" name="label" maxLength={80} placeholder="Ej.: Turno cardiología Dr. López" defaultValue={state.values?.label} className="h-11 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-sm shadow-card focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none" />
      </div>

      <fieldset>
        <legend className="mb-1 text-[15px] font-semibold tracking-tight text-ink">¿Qué querés compartir?</legend>
        <p className="mb-3 text-[13px] text-muted">Sólo lo que marques va a ser visible. Las categorías sensibles nunca vienen marcadas. Tus datos de contacto no se comparten.</p>
        {e.resources ? <p className="mb-2 text-[13px] text-red-600">{e.resources[0]}</p> : null}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <p className="mb-1 px-3 text-xs font-semibold tracking-wide text-muted uppercase">Mi salud</p>
            {HEALTH_SECTIONS.map((s) => (
              <CheckRow key={s.key} name="resources" value={`HEALTH_SECTION:${s.key}`} label={s.label} hint={s.description} />
            ))}
          </div>
          <div>
            <p className="mb-1 px-3 text-xs font-semibold tracking-wide text-muted uppercase">Estudios e historial</p>
            <div className="max-h-[420px] overflow-y-auto">
              {categories.map((c) => (
                <CheckRow key={c.slug} name="resources" value={`RECORD_CATEGORY:${c.slug}`} label={c.name} badge={SENSITIVE_CATEGORIES.has(c.slug) ? "Sensible" : undefined} />
              ))}
            </div>
          </div>
        </div>
      </fieldset>

      <fieldset className="border-t border-line pt-5">
        <legend className="mb-3 text-[15px] font-semibold tracking-tight text-ink">¿Por cuánto tiempo?</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {DURATIONS.map((o) => (
            <label key={o.value} className={cn("flex cursor-pointer items-center justify-center rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors", duration === o.value ? "border-ink bg-ink text-white" : "border-line-strong bg-surface text-ink-soft hover:bg-canvas")}>
              <input type="radio" name="duration" value={o.value} checked={duration === o.value} onChange={() => setDuration(o.value)} className="sr-only" />
              {o.label}
            </label>
          ))}
        </div>
        {duration === "custom" ? (
          <div className="mt-3 max-w-xs space-y-1.5">
            <label htmlFor="customUntil" className="block text-[13px] font-medium text-ink-soft">
              Vence el (hora de Argentina)
            </label>
            <input id="customUntil" name="customUntil" type="datetime-local" required defaultValue={state.values?.customUntil} className="h-11 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-sm shadow-card focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none" />
            <p className="text-xs text-muted">Máximo 30 días.</p>
          </div>
        ) : null}
        {e.duration || e.customUntil ? <p className="mt-2 text-[13px] text-red-600">{(e.duration ?? e.customUntil)![0]}</p> : null}
      </fieldset>

      <fieldset className="border-t border-line pt-5">
        <legend className="mb-1 text-[15px] font-semibold tracking-tight text-ink">Proteger con PIN</legend>
        <p className="mb-3 text-[13px] text-muted">Recomendado: aunque alguien vea el enlace, sin el PIN no puede abrirlo. Tras varios intentos fallidos el acceso se bloquea.</p>
        <div className="space-y-1">
          {[
            { v: "generate", l: "Generar un PIN seguro", h: "6 números al azar, que vas a ver una sola vez." },
            { v: "custom", l: "Elegir mi PIN", h: "Entre 6 y 8 números, sin repetidos ni consecutivos." },
            { v: "none", l: "Sin PIN", h: "Cualquiera con el enlace puede verlo mientras esté vigente." },
          ].map((o) => (
            <label key={o.v} className="flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5 hover:bg-canvas/70 has-[:checked]:bg-brand-50/60">
              <input type="radio" name="pinMode" value={o.v} checked={pinMode === o.v} onChange={() => setPinMode(o.v)} className="mt-0.5 size-4 accent-brand-600" />
              <span>
                <span className="block text-sm font-medium text-ink">{o.l}</span>
                <span className="block text-[13px] text-muted">{o.h}</span>
              </span>
            </label>
          ))}
        </div>
        {pinMode === "custom" ? (
          <div className="mt-2 max-w-[220px] pl-10">
            <label htmlFor="pin" className="sr-only">
              PIN
            </label>
            <input id="pin" name="pin" inputMode="numeric" pattern="[0-9]*" minLength={6} maxLength={8} required autoComplete="off" className="h-11 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-center font-mono text-lg tracking-[0.3em] shadow-card focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none" />
          </div>
        ) : null}
        {e.pin ? <p className="mt-2 pl-10 text-[13px] text-red-600">{e.pin[0]}</p> : null}
      </fieldset>

      <div className="flex justify-end border-t border-line pt-5">
        <SubmitButton size="lg" pendingLabel="Creando…" className="w-full sm:w-auto">
          Crear acceso temporal
        </SubmitButton>
      </div>
    </form>
  );
}
