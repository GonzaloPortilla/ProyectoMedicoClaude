import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardList, FileText, Info } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { SummaryActions } from "@/features/assistant/components/summary-actions";
import { parseSummaryOptions } from "@/features/assistant/summary-options";
import { buildConsultationSummary, SUMMARY_PERIODS, SUMMARY_SECTIONS, type ConsultationSummary } from "@/server/assistant/summary";
import { listActiveCategories } from "@/server/medical/records";
import { requirePatient } from "@/server/patient/context";
import { audit } from "@/server/audit/log";
import { requestContext } from "@/server/audit/request";

export const metadata: Metadata = { title: "Preparar consulta" };

const fmt = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : null);
const SPECIALTY_EXCLUDE = new Set(["cirugias", "internaciones", "vacunas", "recetas", "otros"]);

function summaryText(s: ConsultationSummary): string {
  const out = [s.title, `${s.patientName}${s.age !== null ? ` · ${s.age} años` : ""}`, `Período: ${s.periodLabel}`, ""];
  for (const sec of s.sections) {
    out.push(sec.title.toUpperCase());
    if (sec.note) out.push(sec.note);
    if (!sec.lines.length) out.push(`- ${sec.empty}`);
    for (const l of sec.lines) out.push(`- ${l.text}${l.date ? ` (${fmt(l.date)})` : ""}${l.detail ? `: ${l.detail}` : ""} [${l.origin}]`);
    out.push("");
  }
  if (s.documents.length) {
    out.push("DOCUMENTOS RELACIONADOS");
    for (const d of s.documents) out.push(`- ${d.title}${d.date ? ` (${fmt(d.date)})` : ""}`);
    out.push("");
  }
  out.push(s.disclaimer);
  return out.join("\n");
}

export default async function SummaryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, patientId } = await requirePatient();
  const [sp, categories] = await Promise.all([searchParams, listActiveCategories()]);
  const specialties = categories.filter((c) => !SPECIALTY_EXCLUDE.has(c.slug));
  const generate = sp.generate === "1";
  const all = (k: string) => (Array.isArray(sp[k]) ? (sp[k] as string[]) : typeof sp[k] === "string" ? [sp[k] as string] : []);
  const opts = parseSummaryOptions((k) => all(k)[0] ?? null, all, specialties.map((c) => c.slug));
  const include = generate ? opts.include : SUMMARY_SECTIONS.map((s) => s.key);
  const summary = generate && include.length ? await buildConsultationSummary(patientId, { ...opts, include }) : null;
  if (summary) {
    await audit(
      { action: "CONSULTATION_SUMMARY_GENERATED", actorType: "PATIENT", actorUserId: user.id, subjectPatientId: patientId, resourceType: "PATIENT", resourceId: patientId, metadata: { kind: "view", categorySlug: opts.specialty, duration: opts.period, sections: include } },
      await requestContext(),
    );
  }

  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Preparar consulta" description="Armá un resumen ordenado de tu historial para llevar al turno: elegí la especialidad, el período y qué incluir." />
        <Card className="mb-6">
          <CardBody className="sm:p-6">
            <form className="space-y-5">
              <input type="hidden" name="generate" value="1" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="text-[13px] font-medium text-ink-soft">Especialidad</span>
                  <select name="specialty" defaultValue={opts.specialty} className="block h-11 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-[15px] shadow-card focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none sm:text-sm">
                    <option value="general">General (todas)</option>
                    {specialties.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="text-[13px] font-medium text-ink-soft">Período</span>
                  <select name="period" defaultValue={opts.period} className="block h-11 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-[15px] shadow-card focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none sm:text-sm">
                    {SUMMARY_PERIODS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <fieldset>
                <legend className="mb-2 text-[13px] font-medium text-ink-soft">Incluir</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {SUMMARY_SECTIONS.map((s) => (
                    <label key={s.key} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm ring-1 ring-line ring-inset has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-200">
                      <input type="checkbox" name="include" value={s.key} defaultChecked={include.includes(s.key)} className="size-4 accent-brand-600" />
                      {s.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              {generate && !include.length ? <p className="text-[13px] text-red-600">Elegí al menos una sección.</p> : null}
              <div className="flex justify-end border-t border-line pt-4">
                <Button type="submit">
                  <ClipboardList className="size-4" /> Generar resumen
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      </div>

      {summary ? (
        <article aria-labelledby="summary-title" className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 id="summary-title" className="text-xl font-semibold tracking-tight text-ink">
                {summary.title}
              </h2>
              <p className="text-sm text-muted">
                {summary.patientName}
                {summary.age !== null ? ` · ${summary.age} años` : ""} · {summary.periodLabel} · generado el {fmt(summary.generatedAt.slice(0, 10))}
              </p>
            </div>
            <SummaryActions text={summaryText(summary)} title={summary.title} hidden={{ specialty: opts.specialty, period: opts.period, include }} />
          </div>

          {summary.sections.map((sec) => (
            <Card key={sec.key} className="break-inside-avoid print:border-0 print:shadow-none">
              <CardBody className="sm:p-6">
                <h3 className="text-[15px] font-semibold text-ink">{sec.title}</h3>
                {sec.note ? <p className="mt-1 text-[13px] text-muted">{sec.note}</p> : null}
                <div className="mb-3" />
                {sec.lines.length === 0 ? (
                  <p className="text-sm text-muted">{sec.empty}</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {sec.lines.map((l, i) => (
                      <li key={`${sec.key}-${i}`} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                        <div className="min-w-0">
                          <p className="text-sm font-medium break-words text-ink">{l.source?.href ? <Link href={l.source.href} className="hover:underline">{l.text}</Link> : l.text}</p>
                          {l.detail ? <p className="text-[13px] break-words text-muted">{l.detail}</p> : null}
                          <p className="text-xs text-muted/90">{l.origin}</p>
                        </div>
                        {l.date ? <span className="shrink-0 text-[13px] text-ink-soft tabular-nums">{fmt(l.date)}</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          ))}

          {summary.documents.length ? (
            <Card className="break-inside-avoid print:border-0 print:shadow-none">
              <CardBody className="sm:p-6">
                <h3 className="mb-3 text-[15px] font-semibold text-ink">Documentos relacionados</h3>
                <ul className="space-y-2">
                  {summary.documents.map((d) => (
                    <li key={d.id} className="flex items-center gap-2 text-sm">
                      <FileText className="size-4 shrink-0 text-brand-600" aria-hidden />
                      {d.href ? (
                        <Link href={d.href} className="min-w-0 font-medium break-words text-ink hover:underline">
                          {d.title}
                        </Link>
                      ) : (
                        d.title
                      )}
                      <span className="shrink-0 text-muted">{[d.institution, fmt(d.date)].filter(Boolean).join(" · ")}</span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          ) : null}

          <p className="flex items-start gap-2 rounded-xl bg-canvas p-3 text-[13px] text-ink-soft ring-1 ring-line ring-inset">
            <Info className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /> {summary.disclaimer}
          </p>
        </article>
      ) : null}
    </>
  );
}
