import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { DependentForm } from "@/features/family/components/family-forms";
import { requireRole } from "@/server/auth/dal";

export const metadata: Metadata = { title: "Agregar persona a cargo" };

export default async function NewDependentPage() {
  await requireRole("PATIENT");
  return (
    <>
      <PageHeader eyebrow="Mi familia" title="Agregar persona a cargo" description="Para una hija o hijo menor, una persona bajo tutela o una madre/padre mayor sin cuenta propia. El perfil se crea vacío y queda pendiente de verificación." />
      <Card>
        <CardBody>
          <DependentForm />
        </CardBody>
      </Card>
    </>
  );
}
