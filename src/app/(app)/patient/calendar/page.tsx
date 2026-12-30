import type { Metadata } from "next";
import Link from "next/link";
import { BellRing, CalendarDays, ClipboardCheck, KeyRound, Plus, Stethoscope, TestTube } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { deleteEventAction } from "@/features/calendar/actions";
import { getAgenda, type AgendaItem } from "@/server/calendar/service";
import { arDay } from "@/server/reminders/schedule";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Agenda" };

const KIND = {
  APPOINTMENT: { label: "Consulta", Icon: Stethoscope, tone: "brand" },
  STUDY: { label: "Estudio", Icon: TestTube, tone: "blue" },
  CHECKUP: { label: "Control", Icon: ClipboardCheck, tone: "violet" },
  REMINDER: { label: "Recordatorio", Icon: BellRing, tone: "neutral" },
  ACCESS_EXPIRY: { label: "Vencimiento", Icon: KeyRound, tone: "amber" },
} as const;

const monthLabel = (d: Date) => d.toLocaleDateString("es-AR", { timeZone: "UTC", month: "long", year: "numeric" });
const dayLabel = (d: Date, today: Date) => {
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return "Hoy";
  if (diff === 1) return "Mañana";
  return d.toLocaleDateString("es-AR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
};

function groupByMonth(items: AgendaItem[]) {
  const groups = new Map<string, AgendaItem[]>();
  for (const i of items) {
    const k = monthLabel(i.date);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  return [...groups.entries()];
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { patientId } = await requirePatient();
  const sp = await searchParams;
  const { upcoming, recent } = await getAgenda(patientId);
  const today = arDay(new Date());

  const Row = ({ i }: { i: AgendaItem }) => {
    const k = KIND[i.kind];
    const when = i.precision === "MONTH" ? `En ${monthLabel(i.date)}` : `${dayLabel(i.date, today)}${i.time ? ` · ${i.time}` : ""}`;
    const content = (
      <>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-canvas text-ink-soft ring-1 ring-line ring-inset">
          <k.Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{i.title}</span>
          <span className="block text-[13px] text-muted">
            {when}
            {i.detail ? ` · ${i.detail}` : ""}
          </span>
        </span>
        <Badge tone={k.tone}>{k.label}</Badge>
      </>
    );
    return (
      <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
        {i.href ? (
          <Link href={i.href} className="flex min-w-0 flex-1 items-center gap-3">
            {content}
          </Link>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-3">{content}</span>
        )}
        {i.eventId ? (
          <ConfirmDialog
            title="¿Quitar de la agenda?"
            description={`${i.title} — ${when}. También se borra su recordatorio, si tenía.`}
            confirmLabel="Quitar"
            pendingLabel="Quitando…"
            action={deleteEventAction}
            fields={{ id: i.eventId }}
            trigger={{ content: "Quitar", variant: "ghost", size: "sm", className: "text-red-700" }}
          />
        ) : null}
      </li>
    );
  };

  return (
    <>
      <PageHeader
        title="Agenda"
        description="Tus próximas consultas, estudios, controles y recordatorios. Es sólo para tu organización: no reserva turnos."
        action={
          <ButtonLink href="/patient/calendar/new">
            <Plus className="size-4" /> Agregar
          </ButtonLink>
        }
      />
      {sp.saved ? <Alert tone="success" className="mb-4">Guardado en tu agenda.</Alert> : null}
      {upcoming.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarDays}
            title="No hay nada próximo en tu agenda"
            description="Agregá una consulta, un estudio programado o un próximo control (por ejemplo, «Control cardiológico — febrero 2027»)."
            action={
              <ButtonLink href="/patient/calendar/new?tipo=CHECKUP" size="sm">
                <Plus className="size-4" /> Registrar un próximo control
              </ButtonLink>
            }
            compact
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {groupByMonth(upcoming).map(([month, items]) => (
            <section key={month}>
              <h2 className="mb-2 text-[13px] font-semibold tracking-wide text-muted uppercase first-letter:uppercase">{month}</h2>
              <Card>
                <ul className="divide-y divide-line">
                  {items.map((i) => (
                    <Row key={i.key} i={i} />
                  ))}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}
      {recent.filter((i) => i.eventId).length ? (
        <section className="mt-8">
          <h2 className="mb-2 text-[13px] font-semibold tracking-wide text-muted uppercase">Último mes</h2>
          <Card>
            <ul className="divide-y divide-line opacity-80">
              {recent
                .filter((i) => i.eventId)
                .map((i) => (
                  <Row key={i.key} i={i} />
                ))}
            </ul>
          </Card>
        </section>
      ) : null}
    </>
  );
}
