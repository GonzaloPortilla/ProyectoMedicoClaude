import type { Metadata } from "next";
import Link from "next/link";
import { BellRing, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ReminderToggle } from "@/features/reminders/components/reminder-toggle";
import { deleteReminderAction } from "@/features/reminders/actions";
import { FREQUENCY_LABELS, REMINDER_TYPE_LABELS, WEEKDAYS } from "@/features/reminders/schemas";
import { reminderText } from "@/features/reminders/text";
import { eventWhen, listReminders } from "@/server/reminders/service";
import { requirePatient } from "@/server/patient/context";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Recordatorios" };

const fmtNext = (d: Date) => d.toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default async function RemindersPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { patientId } = await requirePatient();
  const sp = await searchParams;
  const reminders = await listReminders(patientId);

  return (
    <>
      <PageHeader
        title="Recordatorios"
        description="Avisos que configurás vos: medicamentos, turnos, estudios y controles. Llegan a tus notificaciones."
        action={
          <ButtonLink href="/patient/reminders/new">
            <Plus className="size-4" /> Nuevo recordatorio
          </ButtonLink>
        }
      />
      {sp.saved ? <Alert tone="success" className="mb-4">Recordatorio guardado.</Alert> : null}
      <p className="mb-4 text-[13px] text-muted">
        Los avisos se ven en <Link href="/notifications" className="font-medium text-brand-700 hover:underline">Notificaciones</Link>. Podés elegir si además querés recibirlos por email en{" "}
        <Link href="/settings/notifications" className="font-medium text-brand-700 hover:underline">Preferencias</Link>.
      </p>
      {reminders.length === 0 ? (
        <Card>
          <EmptyState icon={BellRing} title="Todavía no tenés recordatorios" description="Por ejemplo: «Enalapril 10 mg — 09:00» todos los días, o un aviso el día antes de tu consulta." compact />
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {reminders.map((r) => {
              const text = reminderText({
                type: r.type,
                title: r.title,
                timeOfDay: r.timeOfDay,
                medication: r.medication ? { name: r.medication.name, doseAmount: r.medication.doseAmount?.toString() ?? null, doseUnit: r.medication.doseUnit, dosage: r.medication.dosage } : null,
                eventWhen: r.event ? eventWhen(r.event) : null,
              });
              const when =
                r.frequency === "WEEKLY"
                  ? `${r.daysOfWeek.map((d) => WEEKDAYS[d]).join(", ")} · ${r.timeOfDay}`
                  : r.frequency === "MONTHLY"
                    ? `Día ${r.dayOfMonth ?? r.startDate.getUTCDate()} de cada mes · ${r.timeOfDay}`
                    : r.frequency === "ONCE"
                      ? `${formatDate(r.startDate)} · ${r.timeOfDay}`
                      : `${FREQUENCY_LABELS[r.frequency]} · ${r.timeOfDay}`;
              const inactiveMed = r.medication && r.medication.status !== "ACTIVE";
              return (
                <li key={r.id} className="flex flex-wrap items-start gap-3 px-4 py-4 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                      {text}
                      <Badge tone="neutral">{REMINDER_TYPE_LABELS[r.type]}</Badge>
                    </p>
                    <p className="text-[13px] text-muted">
                      {when}
                      {r.endDate ? ` · hasta ${formatDate(r.endDate)}` : ""}
                    </p>
                    <p className="mt-0.5 text-[12px] text-muted">
                      {inactiveMed
                        ? "La medicación ya no figura como actual: el recordatorio quedó desactivado."
                        : r.enabled && r.nextRunAt
                          ? `Próximo aviso: ${fmtNext(r.nextRunAt)}`
                          : r.enabled
                            ? "Sin próximos avisos."
                            : "Desactivado."}
                    </p>
                    {r.note ? <p className="mt-1 text-[13px] text-ink-soft">{r.note}</p> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    {!inactiveMed ? <ReminderToggle id={r.id} enabled={r.enabled} label={text} /> : null}
                    <Link href={`/patient/reminders/${r.id}/edit`} aria-label={`Editar ${text}`} className="rounded-lg p-2 text-muted hover:bg-canvas hover:text-ink">
                      <Pencil className="size-4" />
                    </Link>
                    <ConfirmDialog
                      title="¿Eliminar este recordatorio?"
                      description={text}
                      confirmLabel="Eliminar"
                      pendingLabel="Eliminando…"
                      action={deleteReminderAction}
                      fields={{ id: r.id }}
                      trigger={{ content: "Eliminar", variant: "ghost", size: "sm", className: "text-red-700" }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
