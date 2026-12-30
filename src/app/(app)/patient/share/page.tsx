import type { Metadata } from "next";
import Link from "next/link";
import { KeyRound, Link2, Plus, QrCode } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { RevokeShareButton } from "@/features/sharing/components/revoke-share-button";
import { sharedLabels, shortDateTime } from "@/features/sharing/format";
import { listShareLinks } from "@/server/sharing/links";
import { listActiveCategories } from "@/server/medical/records";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Accesos compartidos" };

const STATUS = { active: { label: "Vigente", tone: "brand" }, expired: { label: "Vencido", tone: "neutral" }, revoked: { label: "Revocado", tone: "red" } } as const;

export default async function SharesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { patientId } = await requirePatient("share");
  const [links, categories, { revoked }] = await Promise.all([listShareLinks(patientId), listActiveCategories(), searchParams]);
  const names = new Map(categories.map((c) => [c.slug, c.name]));
  const active = links.filter((l) => l.status === "active");
  const past = links.filter((l) => l.status !== "active");

  return (
    <>
      <PageHeader
        title="Accesos compartidos"
        description="Enlaces temporales para profesionales que no usan Vitalia. Ven sólo lo que elegiste, hasta que venzan o los revoques."
        action={
          <ButtonLink href="/patient/share/new">
            <Plus className="size-4" /> Compartir con un profesional
          </ButtonLink>
        }
      />
      {revoked === "1" ? (
        <Alert tone="success" className="mb-5">
          Acceso revocado. El enlace y sus documentos dejaron de funcionar.
        </Alert>
      ) : null}

      {links.length === 0 ? (
        <Card>
          <EmptyState
            icon={Link2}
            title="Todavía no compartiste ningún acceso"
            description="Si tenés turno con un médico que no usa Vitalia, creá un acceso temporal: elegís qué ve, por cuánto tiempo y, si querés, lo protegés con un PIN."
            action={
              <ButtonLink href="/patient/share/new" size="sm">
                <Plus className="size-4" /> Compartir con un profesional
              </ButtonLink>
            }
          />
        </Card>
      ) : null}

      {[
        { title: "Vigentes", list: active },
        { title: "Anteriores", list: past },
      ].map((group) =>
        group.list.length ? (
          <section key={group.title} className="mb-8" aria-labelledby={`g-${group.title}`}>
            <h2 id={`g-${group.title}`} className="mb-3 text-[15px] font-semibold text-ink">
              {group.title}
            </h2>
            <ul className="space-y-3">
              {group.list.map((l) => (
                <li key={l.id}>
                  <Card className="p-4 sm:p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                          {l.label ?? "Acceso médico temporal"}
                          <Badge tone={STATUS[l.status].tone}>{l.revokedReason === "pin_attempts" ? "Revocado por intentos de PIN" : STATUS[l.status].label}</Badge>
                          {l.hasPin ? (
                            <Badge>
                              <KeyRound className="size-3" aria-hidden /> Con PIN
                            </Badge>
                          ) : null}
                        </p>
                        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
                          <dt className="text-muted">Creado</dt>
                          <dd className="text-ink-soft">{shortDateTime(l.createdAt)}</dd>
                          <dt className="text-muted">{l.status === "revoked" ? "Revocado" : l.status === "expired" ? "Venció" : "Vence"}</dt>
                          <dd className="text-ink-soft">{shortDateTime(l.status === "revoked" && l.revokedAt ? l.revokedAt : l.expiresAt)}</dd>
                          <dt className="text-muted">Compartido</dt>
                          <dd className="break-words text-ink-soft">{sharedLabels(l.resources, names).join(", ")}</dd>
                          <dt className="text-muted">Aperturas</dt>
                          <dd className="text-ink-soft">{l.openCount ? `${l.openCount}${l.lastOpenedAt ? ` · última: ${shortDateTime(l.lastOpenedAt)}` : ""}` : "Todavía no lo abrieron"}</dd>
                        </dl>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <Link href={`/patient/share/${l.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink-soft ring-1 ring-line ring-inset hover:bg-ink/[0.04]">
                          {l.status === "active" ? <QrCode className="size-3.5" aria-hidden /> : null}
                          {l.status === "active" ? "Enlace y QR" : "Ver actividad"}
                        </Link>
                        {l.status === "active" ? <RevokeShareButton id={l.id} /> : null}
                      </div>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ) : null,
      )}
    </>
  );
}
