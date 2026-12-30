import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { toggleOrganizationAction } from "@/features/admin/actions";
import { OrganizationForm } from "@/features/admin/components/organization-form";
import { requireRole } from "@/server/auth/dal";
import { listOrganizations, ORGANIZATION_TYPE_LABELS } from "@/server/catalog/organizations";

export const metadata: Metadata = { title: "Instituciones" };

export default async function AdminOrganizationsPage() {
  await requireRole("ADMIN");
  const orgs = await listOrganizations();
  return (
    <>
      <PageHeader
        eyebrow="Administración"
        title="Catálogo de instituciones"
        description="Hospitales, clínicas, laboratorios y otros centros. Cuando un paciente escribe un nombre que coincide, su registro se vincula a la institución (sin cambiar lo que escribió). No se muestran datos de pacientes, sólo cantidades."
      />
      <div className="space-y-5">
        <Card>
          <CardHeader title="Agregar institución" />
          <CardBody>
            <OrganizationForm types={Object.entries(ORGANIZATION_TYPE_LABELS)} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={`Instituciones (${orgs.length})`} />
          <CardBody>
            <ul className="divide-y divide-line">
              {orgs.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid="organization">
                  <div>
                    <p className="font-medium text-ink">{o.name}</p>
                    <p className="text-sm text-ink-soft">
                      {ORGANIZATION_TYPE_LABELS[o.type]}
                      {o.city ? ` · ${o.city}` : ""}
                      {o.province ? `, ${o.province}` : ""} · {o._count.institutions} registro(s) de pacientes vinculados · {o._count.professionals} profesional(es)
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={o.active ? "brand" : "neutral"}>{o.active ? "Activa" : "Inactiva"}</Badge>
                    {o.source === "CONNECTOR" ? <Badge tone="blue">Conector</Badge> : null}
                    <form action={toggleOrganizationAction}>
                      <input type="hidden" name="id" value={o.id} />
                      <input type="hidden" name="active" value={o.active ? "false" : "true"} />
                      <SubmitButton size="sm" variant="ghost" pendingLabel="…">
                        {o.active ? "Desactivar" : "Activar"}
                      </SubmitButton>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
