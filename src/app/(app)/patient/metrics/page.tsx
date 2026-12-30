import type { Metadata } from "next";
import Link from "next/link";
import { Gauge, LineChart, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricForm } from "@/features/metrics/components/metric-form";
import { deleteMetricAction } from "@/features/metrics/actions";
import { formatMetric, MANUAL_LABEL, manualKey, METRICS, type MetricKey } from "@/features/metrics/config";
import { listMetrics, metricSummaries } from "@/server/metrics/service";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Mis mediciones" };

const fmt = (d: Date) => d.toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function MetricsPage({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  const { patientId } = await requirePatient();
  const { tipo } = await searchParams;
  const initial = tipo && tipo in METRICS ? (tipo as MetricKey) : undefined;
  const [summaries, recent] = await Promise.all([metricSummaries(patientId), listMetrics(patientId, { take: 60 })]);

  return (
    <>
      <PageHeader title="Mis mediciones" description="Peso, presión, frecuencia cardíaca, temperatura, glucemia y saturación que medís vos. Se ven en Evolución, separadas de los resultados de laboratorio." />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Registrar una medición" />
          <CardBody>
            <MetricForm initialType={initial} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Resumen" description="Último valor registrado de cada una." />
          <CardBody>
            {summaries.length ? (
              <ul className="divide-y divide-line">
                {summaries.map((s) => (
                  <li key={s.type} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span>
                      <span className="block text-sm font-medium text-ink">{METRICS[s.type].label}</span>
                      <span className="block text-[12px] text-muted">
                        {s.count === 1 ? "1 registro" : `${s.count} registros`} · último {fmt(s.last.date)}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold text-ink tabular-nums">
                        {s.last.value} <span className="text-[13px] font-normal text-muted">{METRICS[s.type].unit}</span>
                      </span>
                      <Link href={`/patient/evolution?i=${encodeURIComponent(METRICS[s.type].labKey ?? manualKey(s.type))}`} className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:underline">
                        <LineChart className="size-3" /> Evolución
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={Gauge} title="Sin mediciones todavía" description="Registrá tu primera medición con el formulario." compact />
            )}
          </CardBody>
        </Card>
      </div>
      {recent.length ? (
        <Card className="mt-5">
          <CardHeader title="Últimos registros" />
          <CardBody>
            <ul className="divide-y divide-line">
              {recent.map((m) => {
                const def = METRICS[m.type as MetricKey];
                return (
                  <li key={m.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-ink">
                        <span className="font-medium">{def.label}:</span> <span className="tabular-nums">{formatMetric(m.type as MetricKey, m.value, m.value2)}</span> {def.unit}
                      </span>
                      <span className="block text-[12px] text-muted">
                        {fmt(m.measuredAt)}
                        {m.note ? ` · ${m.note}` : ""}
                      </span>
                    </span>
                    <Badge tone="neutral">{MANUAL_LABEL}</Badge>
                    <ConfirmDialog
                      title="¿Eliminar esta medición?"
                      description={`${def.label}: ${formatMetric(m.type as MetricKey, m.value, m.value2)} ${def.unit} — ${fmt(m.measuredAt)}`}
                      confirmLabel="Eliminar"
                      pendingLabel="Eliminando…"
                      action={deleteMetricAction}
                      fields={{ id: m.id }}
                      trigger={{ content: <Trash2 className="size-4" />, ariaLabel: `Eliminar medición de ${def.label}`, variant: "ghost", size: "sm" }}
                    />
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
      ) : null}
    </>
  );
}
