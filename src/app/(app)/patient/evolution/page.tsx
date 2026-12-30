import type { Metadata } from "next";
import { LineChart, Plus, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { EvolutionView } from "@/features/documents/components/evolution-view";
import { getIndicatorSeries, listIndicators } from "@/server/documents/measurements";
import { requirePatient } from "@/server/patient/context";
import { signedFileUrl } from "@/server/files/urls";
import { db } from "@/server/db";
import { metricSeries, metricSummaries } from "@/server/metrics/service";
import { formatMetric, manualKey, METRIC_KEYS, METRICS, parseManualKey } from "@/features/metrics/config";
import type { EvolutionIndicator, ManualData } from "@/features/documents/components/evolution-view";

export const metadata: Metadata = { title: "Evolución" };

export default async function EvolutionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, patientId } = await requirePatient();
  const { i } = await searchParams;
  const [labIndicators, manualSummaries] = await Promise.all([listIndicators({ patientId }), metricSummaries(patientId)]);
  const labKeys = new Set(labIndicators.map((x) => x.key));
  // Las métricas manuales son indicadores propios ("Manual"), salvo que exista el mismo indicador
  // de laboratorio: ahí se muestran juntas, pero diferenciadas (● laboratorio, ○ manual).
  const manualIndicators: EvolutionIndicator[] = manualSummaries
    .filter((m) => !(METRICS[m.type].labKey && labKeys.has(METRICS[m.type].labKey!)))
    .map((m) => ({ key: manualKey(m.type), name: METRICS[m.type].label, count: m.count, lastValue: m.last.value, lastUnit: METRICS[m.type].unit, lastDate: m.last.date, manual: true }));
  const indicators: EvolutionIndicator[] = [...labIndicators, ...manualIndicators];
  const selected = indicators.find((x) => x.key === i) ?? indicators[0];

  if (!selected) {
    const toReview = await db.documentExtraction.findFirst({ where: { patientId, status: "READY_FOR_REVIEW" }, orderBy: { createdAt: "desc" }, select: { recordId: true } });
    return (
      <>
        <PageHeader title="Evolución" description="Tus resultados de laboratorio y tus mediciones a lo largo del tiempo." />
        <Card>
          <EmptyState
            icon={LineChart}
            title="Todavía no hay resultados confirmados"
            description="Cuando subas un análisis, leemos los resultados y te los mostramos para que los confirmes. Los confirmados aparecen acá, ordenados en el tiempo. También podés registrar tus propias mediciones (peso, presión…) en «Mis mediciones»."
            action={
              toReview ? (
                <ButtonLink href={`/patient/documents/${toReview.recordId}/review`} size="sm">
                  <Sparkles className="size-4" /> Revisar resultados detectados
                </ButtonLink>
              ) : (
                <ButtonLink href="/patient/documents/new" size="sm">
                  <Plus className="size-4" /> Subir un análisis
                </ButtonLink>
              )
            }
          />
        </Card>
      </>
    );
  }

  const manualType = parseManualKey(selected.key) ?? METRIC_KEYS.find((k) => METRICS[k].labKey === selected.key) ?? null;
  const [series, manualRows] = await Promise.all([
    selected.manual ? Promise.resolve([]) : getIndicatorSeries({ patientId }, selected.key),
    manualType ? metricSeries(patientId, manualType) : Promise.resolve([]),
  ]);
  const manual: ManualData | null =
    manualType && manualRows.length
      ? {
          label: METRICS[manualType].label,
          unit: METRICS[manualType].unit,
          firstLabel: METRICS[manualType].firstLabel,
          secondLabel: METRICS[manualType].second?.label,
          rows: manualRows.map((r) => ({ id: r.id, date: r.measuredAt, value: Number(r.value), value2: r.value2 === null ? null : Number(r.value2), display: formatMetric(manualType, r.value, r.value2), note: r.note })),
        }
      : null;
  return (
    <>
      <PageHeader
        title="Evolución"
        description="Tus resultados confirmados y tus mediciones a lo largo del tiempo. Tocá un punto de laboratorio para abrir el estudio del que proviene."
        action={
          <ButtonLink href="/patient/metrics" variant="secondary" size="sm">
            <Plus className="size-4" /> Registrar medición
          </ButtonLink>
        }
      />
      <EvolutionView
        viewer="patient"
        indicators={indicators}
        selected={selected}
        series={series}
        manual={manual}
        indicatorHref={(key) => `/patient/evolution?i=${encodeURIComponent(key)}`}
        recordHref={(id) => `/patient/documents/${id}`}
        fileHref={(fileId) => signedFileUrl(user.id, fileId)}
      />
    </>
  );
}
