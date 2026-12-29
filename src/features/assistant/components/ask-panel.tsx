"use client";

import Link from "next/link";
import { ArrowUp, CircleSlash, FileText, SearchX, ShieldAlert, Sparkles } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import type { AskState } from "@/features/assistant/actions";
import type { AssistantAnswer, SourceRef } from "@/server/assistant/assistant";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { cn } from "@/lib/utils";

const dateFmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const fmt = (iso: string | null) => (iso ? dateFmt.format(new Date(`${iso}T00:00:00Z`)) : null);

function Sources({ sources, viewer }: { sources: SourceRef[]; viewer: "patient" | "doctor" }) {
  if (!sources.length) return null;
  return (
    <div className="mt-4 border-t border-line pt-3">
      <p className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{sources.length === 1 ? "Fuente" : "Fuentes"}</p>
      <ul className="space-y-2">
        {sources.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 rounded-xl bg-canvas/70 p-3 ring-1 ring-line ring-inset sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium break-words text-ink">
                {s.title}
                {s.detail ? <span className="font-normal text-ink-soft"> · {s.detail}</span> : null}
              </p>
              <p className="text-xs break-words text-muted">{[s.kindLabel, s.institution, s.professional, fmt(s.date)].filter(Boolean).join(" · ")}</p>
            </div>
            {s.href ? (
              <Link href={s.href} className={buttonClasses({ variant: "secondary", size: "sm", className: "shrink-0" })}>
                <FileText className="size-3.5" aria-hidden /> {s.kind === "record" || s.kind === "report" || s.kind === "measurement" ? (viewer === "patient" ? "Ver estudio" : "Ver registro") : "Ver"}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AnswerCard({ question, answer, viewer }: { question: string; answer: AssistantAnswer; viewer: "patient" | "doctor" }) {
  const Icon = answer.status === "restricted" || answer.status === "denied" ? ShieldAlert : answer.status === "not_found" ? SearchX : Sparkles;
  return (
    <article className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5" aria-label={`Respuesta a: ${question}`}>
      <p className="mb-3 text-sm font-medium text-ink-soft">
        <span className="sr-only">Pregunta: </span>«{question}»
      </p>
      <div className="flex gap-3">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset",
            answer.status === "restricted" ? "bg-amber-50 text-amber-700 ring-amber-200" : answer.status === "not_found" ? "bg-ink/[0.04] text-muted ring-line" : "bg-brand-50 text-brand-600 ring-brand-100",
          )}
        >
          <Icon className="size-4" aria-hidden />
        </span>
        <p className="min-w-0 pt-1 text-[15px] leading-relaxed break-words whitespace-pre-line text-ink">{answer.text}</p>
      </div>
      <Sources sources={answer.sources} viewer={viewer} />
    </article>
  );
}

export function AskPanel({
  action,
  examples,
  viewer,
  patientId,
}: {
  action: (prev: AskState, formData: FormData) => Promise<AskState>;
  examples: string[];
  viewer: "patient" | "doctor";
  patientId?: string;
}) {
  const [state, formAction] = useActionState(action, {} as AskState);
  const [history, setHistory] = useState<{ q: string; a: AssistantAnswer; at: number }[]>([]);
  const [text, setText] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const lastAt = useRef<number | undefined>(undefined);

  // Cada respuesta nueva se agrega arriba del historial de la sesión (sólo en esta pantalla).
  useEffect(() => {
    if (state.answer && state.at && state.at !== lastAt.current) {
      lastAt.current = state.at;
      setHistory((h) => [{ q: state.question ?? "", a: state.answer!, at: state.at! }, ...h].slice(0, 8));
      setText("");
    }
  }, [state]);

  return (
    <div className="space-y-5">
      <form ref={formRef} action={formAction} className="rounded-2xl border border-line bg-surface p-3 shadow-card focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-500/15">
        {patientId ? <input type="hidden" name="patientId" value={patientId} /> : null}
        <label htmlFor="question" className="sr-only">
          Tu pregunta
        </label>
        <textarea
          id="question"
          name="question"
          rows={2}
          maxLength={300}
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (text.trim().length >= 3) formRef.current?.requestSubmit();
            }
          }}
          placeholder={viewer === "patient" ? "Ej.: ¿Cuándo fue mi último análisis de sangre?" : "Ej.: Mostrame los últimos análisis"}
          className="block w-full resize-none border-0 bg-transparent px-2 py-1.5 text-[15px] text-ink placeholder:text-muted/70 focus:outline-none"
        />
        <div className="flex items-center justify-between gap-3 px-2 pt-1">
          <p className="text-xs text-muted">{viewer === "patient" ? "Responde sólo con datos de tu cuenta, con sus fuentes." : "Responde sólo con lo que el paciente te autorizó."}</p>
          <SubmitButton size="sm" pendingLabel="Buscando…" disabled={text.trim().length < 3} aria-label="Preguntar">
            <ArrowUp className="size-4" aria-hidden /> Preguntar
          </SubmitButton>
        </div>
      </form>

      <div className="flex flex-wrap gap-2" aria-label="Preguntas de ejemplo">
        {examples.map((e) => (
          <button
            key={e}
            type="button"
            onClick={() => {
              setText(e);
              requestAnimationFrame(() => formRef.current?.requestSubmit());
            }}
            className="rounded-full bg-surface px-3 py-1.5 text-[13px] text-ink-soft ring-1 ring-line ring-inset hover:bg-brand-50 hover:text-brand-800 hover:ring-brand-200"
          >
            {e}
          </button>
        ))}
      </div>

      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      <div className="space-y-4" aria-live="polite">
        {history.map((h) => (
          <AnswerCard key={h.at} question={h.q} answer={h.a} viewer={viewer} />
        ))}
      </div>

      <p className="flex items-start gap-2 text-xs text-muted">
        <CircleSlash className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        No diagnostica, no receta ni interpreta síntomas o resultados. Las respuestas se arman únicamente con la información guardada en la cuenta{viewer === "doctor" ? " y autorizada por el paciente" : ""}, y siempre muestran de dónde salen.
      </p>
    </div>
  );
}
