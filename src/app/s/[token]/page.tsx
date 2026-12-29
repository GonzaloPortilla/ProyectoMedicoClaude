import Link from "next/link";
import { CalendarClock, ChevronRight, Lock, Paperclip } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { CategoryIcon } from "@/features/records/components/category-icon";
import { GuestStatus, formatValidUntil } from "@/features/sharing/components/guest-status";
import { PinForm } from "@/features/sharing/components/pin-form";
import { BLOOD_TYPE_LABELS, SEVERITY_LABELS } from "@/features/health/config";
import { SEX_LABELS } from "@/features/patient/schemas";
import { guestState } from "@/server/sharing/guest-context";
import { getGuestOverview } from "@/server/sharing/guest";
import { recordShareOpened } from "@/server/sharing/links";
import { requestContext } from "@/server/audit/request";
import { formatDate, joinUnique } from "@/lib/utils";

function Header({ name, until }: { name: string; until: Date }) {
  return (
    <div className="mb-6">
      <p className="text-xs font-semibold tracking-wide text-brand-700 uppercase">Acceso temporal</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink">Información compartida por {name}</h1>
      <p className="mt-1 text-sm text-ink-soft">
        Acceso válido hasta: <span className="font-medium text-ink">{formatValidUntil(until)}</span>
      </p>
    </div>
  );
}

function List({ items }: { items: { key: string; primary: string; secondary?: string | null; badge?: string | null }[] }) {
  if (!items.length) return <p className="text-sm text-muted">Sin datos cargados.</p>;
  return (
    <ul className="divide-y divide-line">
      {items.map((i) => (
        <li key={i.key} className="py-2 first:pt-0 last:pb-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
            {i.primary}
            {i.badge ? <Badge tone="amber">{i.badge}</Badge> : null}
          </p>
          {i.secondary ? <p className="text-[13px] text-muted">{i.secondary}</p> : null}
        </li>
      ))}
    </ul>
  );
}

export default async function SharedPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const state = await guestState(token);
  if (state.kind === "error") return <GuestStatus status={state.status} />;
  const { share } = state;
  if (state.kind === "pin") {
    return (
      <div className="mx-auto max-w-md">
        <Header name={share.patientName} until={share.expiresAt} />
        <Card className="p-6">
          <p className="mb-4 flex items-start gap-2 text-sm text-ink-soft">
            <Lock className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden /> El paciente protegió este acceso con un PIN.
          </p>
          <PinForm token={token} />
        </Card>
      </div>
    );
  }

  await recordShareOpened(share.linkId, share.patientId, await requestContext());
  const { overview, timeline } = await getGuestOverview(share.access, token);
  const g = overview.general;
  const sections = [
    g
      ? {
          key: "general",
          title: "Datos generales",
          body: (
            <List
              items={[
                g.dateOfBirth ? { key: "dob", primary: `Nacimiento: ${formatDate(g.dateOfBirth)}` } : null,
                g.sex ? { key: "sex", primary: `Sexo: ${SEX_LABELS[g.sex]}` } : null,
                g.healthProfile?.bloodType ? { key: "bt", primary: `Grupo sanguíneo: ${BLOOD_TYPE_LABELS[g.healthProfile.bloodType]}` } : null,
                g.healthProfile?.heightCm ? { key: "h", primary: `Altura: ${g.healthProfile.heightCm} cm` } : null,
                g.healthProfile?.weightKg ? { key: "w", primary: `Peso: ${g.healthProfile.weightKg} kg` } : null,
              ].filter((x): x is { key: string; primary: string } => !!x)}
            />
          ),
        }
      : null,
    overview.allergies ? { key: "allergies", title: "Alergias", body: <List items={overview.allergies.map((a) => ({ key: a.id, primary: a.name, secondary: a.reaction, badge: a.severity !== "UNKNOWN" ? SEVERITY_LABELS[a.severity] : null }))} /> } : null,
    overview.conditions ? { key: "conditions", title: "Antecedentes personales", body: <List items={overview.conditions.map((c) => ({ key: c.id, primary: c.name, secondary: c.status === "ACTIVE" ? "Activa" : "Resuelta" }))} /> } : null,
    overview.medications ? { key: "medications", title: "Medicación registrada", body: <List items={overview.medications.map((m) => ({ key: m.id, primary: m.name, secondary: joinUnique([m.dosage, m.frequency]) || null }))} /> } : null,
    overview.familyHistory ? { key: "family", title: "Antecedentes familiares", body: <List items={overview.familyHistory.map((f) => ({ key: f.id, primary: f.condition, secondary: f.relationship }))} /> } : null,
  ].filter((x): x is { key: string; title: string; body: React.JSX.Element } => !!x);

  return (
    <>
      <Header name={share.patientName} until={share.expiresAt} />
      {sections.length ? (
        <div className="mb-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {sections.map((s) => (
            <Card key={s.key}>
              <CardHeader title={s.title} />
              <CardBody>{s.body}</CardBody>
            </Card>
          ))}
        </div>
      ) : null}

      {timeline.length || share.access.permissions.size > sections.length ? (
        <section aria-labelledby="records">
          <h2 id="records" className="mb-3 text-[17px] font-semibold tracking-tight text-ink">
            Estudios e historial compartidos
          </h2>
          {timeline.length === 0 ? (
            <Card className="px-6 py-10 text-center text-sm text-muted">No hay registros en las categorías compartidas.</Card>
          ) : (
            <Card className="overflow-hidden">
              <ul className="divide-y divide-line">
                {timeline.map((t) => {
                  const body = (
                    <>
                      <CategoryIcon slug={t.categorySlug} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium break-words text-ink">{t.title}</p>
                        <p className="text-[13px] break-words text-muted">{joinUnique([t.categoryName, t.specialty, t.institution, t.professional])}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="text-[13px] text-ink-soft tabular-nums">{formatDate(t.date)}</span>
                        {t.fileCount ? (
                          <span className="inline-flex items-center gap-1 text-xs text-muted">
                            <Paperclip className="size-3" /> {t.fileCount}
                          </span>
                        ) : null}
                      </div>
                      {t.href ? <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden /> : null}
                    </>
                  );
                  return (
                    <li key={t.key}>
                      {t.href ? (
                        <Link href={t.href} className="flex items-center gap-4 px-4 py-3.5 hover:bg-canvas/60 sm:px-6">
                          {body}
                        </Link>
                      ) : (
                        <div className="flex items-center gap-4 px-4 py-3.5 sm:px-6">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </section>
      ) : null}

      <p className="mt-8 flex items-start gap-2 text-xs text-muted">
        <CalendarClock className="mt-0.5 size-3.5 shrink-0" aria-hidden /> El paciente eligió qué compartir y puede revocar este acceso en cualquier momento. Cada vista y cada documento abierto quedan registrados en su cuenta.
      </p>
    </>
  );
}
