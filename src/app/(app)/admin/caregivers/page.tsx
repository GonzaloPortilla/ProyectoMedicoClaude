import type { Metadata } from "next";
import { UsersRound } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { DecideLinkForm } from "@/features/family/components/family-forms";
import { RELATIONSHIP_LABELS } from "@/features/family/labels";
import { formatDate } from "@/lib/utils";
import { requireRole } from "@/server/auth/dal";
import { listPendingLinksForAdmin } from "@/server/persons/links";

export const metadata: Metadata = { title: "Vínculos familiares" };

export default async function AdminCaregiversPage() {
  await requireRole("ADMIN");
  const pending = await listPendingLinksForAdmin();
  return (
    <>
      <PageHeader
        eyebrow="Administración"
        title="Vínculos pendientes"
        description="Verificá la documentación declarada (fuera de la app, por el canal de soporte) antes de aprobar. Acá no se ve ninguna información de salud."
      />
      {pending.length === 0 ? (
        <EmptyState icon={UsersRound} title="No hay vínculos pendientes" description="Cuando alguien declare una persona a cargo, aparece acá para revisar." />
      ) : (
        <div className="space-y-4">
          {pending.map((l) => (
            <Card key={l.id} data-testid="pending-link">
              <CardBody className="grid gap-4 sm:grid-cols-[1fr_minmax(0,22rem)]">
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-ink-soft">Solicita</dt>
                  <dd className="text-ink">
                    {l.account.firstName} {l.account.lastName} · {l.account.email}
                  </dd>
                  <dt className="text-ink-soft">Persona</dt>
                  <dd className="text-ink">
                    {l.patient.firstName} {l.patient.lastName}
                    {l.patient.dateOfBirth ? ` · nació el ${formatDate(l.patient.dateOfBirth)}` : ""}
                    {l.patient.userId ? " · tiene cuenta propia" : " · sin cuenta"}
                  </dd>
                  <dt className="text-ink-soft">Vínculo</dt>
                  <dd className="text-ink">{RELATIONSHIP_LABELS[l.relationship]}</dd>
                  <dt className="text-ink-soft">Documentación</dt>
                  <dd className="text-ink">{l.evidenceType ?? "No indicada"}</dd>
                  {l.note ? (
                    <>
                      <dt className="text-ink-soft">Nota</dt>
                      <dd className="text-ink">{l.note}</dd>
                    </>
                  ) : null}
                  <dt className="text-ink-soft">Solicitado</dt>
                  <dd className="text-ink">{formatDate(l.createdAt)}</dd>
                </dl>
                <DecideLinkForm linkId={l.id} />
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
