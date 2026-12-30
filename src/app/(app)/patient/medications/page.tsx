import type { Metadata } from "next";
import Link from "next/link";
import { BellRing, FileText, Pencil, Pill, Plus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { OriginBadge } from "@/components/status/source-badge";
import { MEDICATION_STATUS_LABELS, MEDICATION_STATUS_TONES, medicationDetail, type MedicationStatusKey } from "@/features/medications/format";
import { StatusChange } from "@/features/medications/components/status-change";
import { deleteMedicationAction } from "@/features/medications/actions";
import { listMedications } from "@/server/medical/medications";
import { requirePatient } from "@/server/patient/context";
import { cn, formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Medicación" };

const TABS: { key: MedicationStatusKey | "all"; label: string }[] = [
  { key: "ACTIVE", label: "Actual" },
  { key: "COMPLETED", label: "Finalizada" },
  { key: "SUSPENDED", label: "Suspendida" },
  { key: "HISTORICAL", label: "Histórica" },
  { key: "all", label: "Todas" },
];

export default async function MedicationsPage({ searchParams }: { searchParams: Promise<{ estado?: string; saved?: string }> }) {
  const { patientId } = await requirePatient();
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.estado)?.key ?? "ACTIVE";
  const all = await listMedications(patientId);
  const meds = tab === "all" ? all : all.filter((m) => m.status === tab);
  const count = (k: string) => (k === "all" ? all.length : all.filter((m) => m.status === k).length);

  return (
    <>
      <PageHeader
        title="Medicación"
        description="Lo que tomás y tomaste, con su origen. Vitalia registra y recuerda; no indica dosis ni cambios."
        action={
          <ButtonLink href="/patient/medications/new">
            <Plus className="size-4" /> Agregar medicación
          </ButtonLink>
        }
      />
      {sp.saved ? <Alert tone="success" className="mb-4">Medicación guardada.</Alert> : null}

      <nav aria-label="Estado" className="mb-4 flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "ACTIVE" ? "/patient/medications" : `/patient/medications?estado=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn("rounded-full px-3 py-1.5 text-[13px] font-medium ring-1 ring-inset", tab === t.key ? "bg-ink text-white ring-ink" : "bg-surface text-ink-soft ring-line hover:bg-canvas")}
          >
            {t.label} <span className="tabular-nums opacity-70">{count(t.key)}</span>
          </Link>
        ))}
      </nav>

      {meds.length === 0 ? (
        <Card>
          <EmptyState icon={Pill} title={tab === "ACTIVE" ? "No tenés medicación actual registrada" : "No hay medicación en este estado"} description="Cargá lo que te indicaron para tenerlo a mano en la consulta y en tu ficha de emergencia." compact />
        </Card>
      ) : (
        <ul className="space-y-3">
          {meds.map((m) => {
            const own = m.source === "PATIENT";
            const activeReminders = m.reminders.filter((r) => r.enabled);
            return (
              <li key={m.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-ink">
                        {m.name}
                        {m.activeIngredient ? <span className="text-sm font-normal text-muted">({m.activeIngredient})</span> : null}
                      </p>
                      {medicationDetail(m) ? <p className="mt-0.5 text-sm text-ink-soft">{medicationDetail(m)}</p> : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={MEDICATION_STATUS_TONES[m.status]}>{MEDICATION_STATUS_LABELS[m.status]}</Badge>
                      <OriginBadge source={m.source} />
                    </div>
                  </div>
                  <dl className="mt-3 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
                    {m.startedOn ? <Row label="Inicio" value={formatDate(m.startedOn)} /> : null}
                    {m.endedOn ? <Row label={m.status === "ACTIVE" ? "Fin previsto" : "Finalización"} value={formatDate(m.endedOn)} /> : null}
                    {m.reason ? <Row label="Motivo" value={m.reason} /> : null}
                    {m.professionalName || m.institution ? <Row label="Indicada por" value={[m.professionalName, m.institution?.name].filter(Boolean).join(" · ")} /> : null}
                    {!own && m.createdBy ? <Row label="Cargada por" value={`${m.createdBy.firstName} ${m.createdBy.lastName}`} /> : null}
                    {m.notes ? <Row label="Notas" value={m.notes} /> : null}
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-[13px]">
                    {m.sourceRecord ? (
                      <Link href={`/patient/documents/${m.sourceRecord.id}`} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:text-brand-900">
                        <FileText className="size-3.5" /> {m.sourceRecord.title}
                      </Link>
                    ) : null}
                    {m.status === "ACTIVE" ? (
                      <Link href={activeReminders.length ? "/patient/reminders" : `/patient/reminders/new?medicationId=${m.id}`} className="inline-flex items-center gap-1 font-medium text-brand-700 hover:text-brand-900">
                        <BellRing className="size-3.5" />
                        {activeReminders.length ? `Recordatorio: ${activeReminders.map((r) => r.timeOfDay).join(", ")}` : "Crear recordatorio"}
                      </Link>
                    ) : null}
                    {own ? (
                      <Link href={`/patient/medications/${m.id}/edit`} className="inline-flex items-center gap-1 font-medium text-ink-soft hover:text-ink">
                        <Pencil className="size-3.5" /> Editar
                      </Link>
                    ) : null}
                    {own ? (
                      <ConfirmDialog
                        title={`¿Eliminar ${m.name}?`}
                        description="Se borra de tu lista y se apagan sus recordatorios. Si la dejaste de tomar, podés marcarla como finalizada o suspendida y conservar el historial."
                        confirmLabel="Eliminar"
                        pendingLabel="Eliminando…"
                        action={deleteMedicationAction}
                        fields={{ id: m.id }}
                        trigger={{ content: "Eliminar", variant: "ghost", size: "sm", className: "text-red-700" }}
                      />
                    ) : null}
                  </div>
                  <div className="mt-2">
                    <StatusChange id={m.id} current={m.status} />
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 text-muted">{label}:</dt>
      <dd className="min-w-0 break-words text-ink-soft">{value}</dd>
    </div>
  );
}
