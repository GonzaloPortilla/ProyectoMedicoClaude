import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, CircleAlert, Copy, Loader2, ScanSearch } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ImportAutoRefresh } from "@/features/imports/components/import-progress";
import { SummaryLine } from "@/features/imports/components/summary-line";
import { getImportBatch, type ItemState } from "@/server/imports/service";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Importación" };

const STATE: Record<ItemState, { label: string; tone: "brand" | "amber" | "red" | "neutral" | "blue"; Icon: typeof Loader2 }> = {
  pending: { label: "Sin recibir", tone: "neutral", Icon: Loader2 },
  processing: { label: "Procesando", tone: "blue", Icon: Loader2 },
  review: { label: "Para revisar", tone: "amber", Icon: ScanSearch },
  confirmed: { label: "Confirmado", tone: "brand", Icon: CheckCircle2 },
  failed: { label: "Error", tone: "red", Icon: CircleAlert },
  rejected: { label: "Error", tone: "red", Icon: CircleAlert },
  duplicate: { label: "Ya estaba cargado", tone: "neutral", Icon: Copy },
};

export default async function ImportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { patientId } = await requirePatient();
  const { id } = await params;
  const batch = await getImportBatch(patientId, id);
  if (!batch) notFound();
  const s = batch.summary;
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 100;

  return (
    <>
      <ImportAutoRefresh active={!s.finished} />
      <PageHeader eyebrow="Importar estudios" title={`Importación ${batch.createdAt.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "numeric" })}`} />
      <Card className="mb-5 p-5">
        <div role="status" aria-live="polite">
          {s.finished ? (
            <p className="text-[15px] font-semibold text-ink">
              {s.processed} procesado{s.processed === 1 ? "" : "s"}
              {s.needsReview ? ` · ${s.needsReview} necesita${s.needsReview === 1 ? "" : "n"} revisión` : ""}
              {s.failed ? ` · ${s.failed} falló` : ""}
              {s.duplicates ? ` · ${s.duplicates} ya cargado${s.duplicates === 1 ? "" : "s"}` : ""}
            </p>
          ) : (
            <p className="text-[15px] font-semibold text-ink">
              Procesando {Math.min(s.done + 1, s.total)} de {s.total}
            </p>
          )}
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-canvas ring-1 ring-line ring-inset">
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-2">
            <SummaryLine s={s} />
          </div>
          {!s.finished ? <p className="mt-2 text-[13px] text-muted">Podés seguir usando Vitalia: te avisamos en Notificaciones cuando termine.</p> : null}
        </div>
      </Card>
      <Card>
        <ul className="divide-y divide-line">
          {batch.items.map((i) => {
            const st = STATE[i.state];
            const href = i.recordId ? (i.state === "review" ? `/patient/documents/${i.recordId}/review` : `/patient/documents/${i.recordId}`) : i.duplicateOfRecordId ? `/patient/documents/${i.duplicateOfRecordId}` : null;
            return (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <st.Icon className={`size-4 shrink-0 ${i.state === "processing" ? "animate-spin text-blue-600" : "text-muted"}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{i.name}</span>
                  {i.error ? <span className="block text-[12px] text-red-700">{i.error}</span> : i.recordTitle && i.recordTitle !== i.name ? <span className="block truncate text-[12px] text-muted">{i.recordTitle}</span> : null}
                </span>
                <Badge tone={st.tone}>{st.label}</Badge>
                {href ? (
                  <Link href={href} className="text-[13px] font-medium text-brand-700 hover:text-brand-900">
                    {i.state === "review" ? "Revisar" : "Ver"}
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
