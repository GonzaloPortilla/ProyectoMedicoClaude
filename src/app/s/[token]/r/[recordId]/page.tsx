import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft, ExternalLink, FileText } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { SourceBadge } from "@/components/status/source-badge";
import { ReportView } from "@/features/access/components/report-view";
import { MeasurementList } from "@/features/documents/components/measurement-list";
import { GuestStatus, formatValidUntil } from "@/features/sharing/components/guest-status";
import { guestState } from "@/server/sharing/guest-context";
import { auditGuestRecordView, getGuestRecord, signedShareFileUrl } from "@/server/sharing/guest";
import { requestContext } from "@/server/audit/request";
import { formatBytes } from "@/lib/text";
import { formatDate } from "@/lib/utils";

export default async function SharedRecordPage({ params }: { params: Promise<{ token: string; recordId: string }> }) {
  const { token, recordId } = await params;
  const state = await guestState(token);
  if (state.kind === "error") return <GuestStatus status={state.status} />;
  // Con PIN pendiente se vuelve a la portada del enlace (pide el PIN).
  if (state.kind === "pin") redirect(`/s/${token}`);
  const { share } = state;
  // Sólo si es de ESTE paciente y de una categoría compartida.
  const record = await getGuestRecord(share.access, recordId);
  if (!record) notFound();
  await auditGuestRecordView(share.access, record.id, record.category.slug, await requestContext());

  return (
    <>
      <Link href={`/s/${token}`} className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="size-4" aria-hidden /> Volver a la información compartida
      </Link>
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{record.title}</h1>
        <p className="text-sm text-muted">
          {record.category.name} · {formatDate(record.occurredOn)} · acceso válido hasta {formatValidUntil(share.expiresAt)}
        </p>
      </div>
      {record.report ? (
        <div className="mb-5">
          <ReportView report={record.report} />
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Detalle" />
          <CardBody>
            <dl className="divide-y divide-line">
              {(
                [
                  ["Categoría", record.category.name],
                  ["Fecha", formatDate(record.occurredOn)],
                  ["Especialidad", record.specialty],
                  ["Institución", record.institution?.name],
                  ["Profesional", record.professionalName],
                ].filter(([, v]) => v) as [string, string][]
              ).map(([l, v]) => (
                <div key={l} className="flex flex-col gap-0.5 py-2.5 first:pt-0 sm:flex-row sm:gap-3">
                  <dt className="shrink-0 text-sm text-muted sm:w-32">{l}</dt>
                  <dd className="min-w-0 text-sm font-medium break-words text-ink">{v}</dd>
                </div>
              ))}
              <div className="flex items-center gap-3 py-2.5">
                <dt className="shrink-0 text-sm text-muted sm:w-32">Origen</dt>
                <dd>
                  <SourceBadge source={record.source} />
                </dd>
              </div>
            </dl>
            {record.description ? <p className="mt-4 rounded-xl bg-canvas/70 p-3.5 text-sm break-words whitespace-pre-line text-ink-soft">{record.description}</p> : null}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Documentos" description={record.files.length ? "Se abren de forma privada y cada apertura queda registrada para el paciente." : undefined} />
          <CardBody>
            {record.files.length === 0 ? (
              <p className="text-sm text-muted">Sin documentos adjuntos.</p>
            ) : (
              <ul className="space-y-3">
                {record.files.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 rounded-xl border border-line p-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-100 ring-inset">
                      <FileText className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{f.originalName}</p>
                      <p className="text-xs text-muted">{formatBytes(f.sizeBytes)}</p>
                    </div>
                    <a href={signedShareFileUrl(token, share.linkId, f.id)} target="_blank" rel="noopener noreferrer" className={buttonClasses({ variant: "secondary", size: "sm" })}>
                      <ExternalLink className="size-3.5" /> Ver documento
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
      {record.measurements.length ? (
        <Card className="mt-5">
          <CardHeader title={`Resultados (${record.measurements.length})`} description="Extraídos del documento y confirmados por el paciente. El documento original es la fuente." />
          <CardBody>
            <MeasurementList recordId={record.id} measurements={record.measurements} source={{ title: record.title, institution: record.institution?.name ?? null, date: record.occurredOn }} concepts={[]} editable={false} />
          </CardBody>
        </Card>
      ) : null}
    </>
  );
}
