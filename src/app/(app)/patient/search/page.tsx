import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MessageCircleQuestion, Search } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { searchUnified } from "@/server/assistant/assistant";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Buscar" };

const EXAMPLES = ["glucemia", "cardiología", "estudios 2025", "laboratorio octubre", "atorvastatina", "último electrocardiograma", "últimos valores de colesterol"];
const dateFmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, patientId } = await requirePatient();
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.slice(0, 100) : "";
  const results = query.trim().length >= 2 ? await searchUnified({ viewer: "patient", patientId }, query, { actorUserId: user.id }) : null;

  return (
    <>
      <PageHeader title="Buscar" description="Estudios, informes, médicos, instituciones, medicación, antecedentes, alergias, vacunas y resultados de laboratorio. Podés escribir con tus palabras." />

      <form role="search" className="mb-4 flex gap-2">
        <div className="relative flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            name="q"
            defaultValue={query}
            autoFocus
            maxLength={100}
            placeholder="Ej.: análisis que me hice en 2025"
            aria-label="Buscar en mi información"
            className="h-12 w-full rounded-2xl border border-line-strong bg-surface pr-4 pl-10 text-[15px] shadow-card placeholder:text-muted/70 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none"
          />
        </div>
        <Button type="submit" size="lg">
          Buscar
        </Button>
      </form>
      <div className="mb-6 flex flex-wrap gap-2" aria-label="Búsquedas de ejemplo">
        {EXAMPLES.map((e) => (
          <Link key={e} href={`/patient/search?q=${encodeURIComponent(e)}`} className="rounded-full bg-surface px-3 py-1.5 text-[13px] text-ink-soft ring-1 ring-line ring-inset hover:bg-brand-50 hover:text-brand-800">
            {e}
          </Link>
        ))}
      </div>

      {!results ? null : results.total === 0 ? (
        <Card>
          <EmptyState
            icon={Search}
            title="No encontré esa información en tu historial"
            description="Probá con otras palabras: el nombre del estudio, la institución, el médico, un medicamento o un año."
            action={
              <ButtonLink href="/patient/ask" variant="secondary" size="sm">
                <MessageCircleQuestion className="size-4" /> Preguntale a tu historial
              </ButtonLink>
            }
          />
        </Card>
      ) : (
        <div className="space-y-6">
          <p className="text-sm text-muted" role="status">
            {results.total === 1 ? "1 resultado" : `${results.total} resultados`} para «{results.query}»
          </p>
          {results.groups.map((g) => (
            <section key={g.kind} aria-labelledby={`g-${g.kind}`}>
              <h2 id={`g-${g.kind}`} className="mb-2 text-sm font-semibold text-ink">
                {g.label} <span className="font-normal text-muted">({g.items.length})</span>
              </h2>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-line">
                  {g.items.map((i) => {
                    const body = (
                      <>
                        <div className="min-w-0 flex-1">
                          <p className="font-medium break-words text-ink">
                            {i.title}
                            {i.detail ? <span className="font-normal text-ink-soft"> · {i.detail}</span> : null}
                          </p>
                          <p className="text-[13px] break-words text-muted">{[i.institution, i.professional].filter(Boolean).join(" · ") || i.kindLabel}</p>
                        </div>
                        {i.date ? <span className="shrink-0 text-[13px] text-ink-soft tabular-nums">{dateFmt.format(new Date(`${i.date}T00:00:00Z`))}</span> : null}
                        {i.href ? <ArrowRight className="size-4 shrink-0 text-muted" aria-hidden /> : null}
                      </>
                    );
                    return (
                      <li key={i.id}>
                        {i.href ? (
                          <Link href={i.href} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas/60 sm:px-5">
                            {body}
                          </Link>
                        ) : (
                          <div className="flex items-center gap-3 px-4 py-3 sm:px-5">{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
