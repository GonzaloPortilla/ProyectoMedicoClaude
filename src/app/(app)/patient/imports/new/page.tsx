import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { ImportUploader } from "@/features/imports/components/import-uploader";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Nueva importación" };

export default async function NewImportPage() {
  const { patientId } = await requirePatient("edit");
  return (
    <>
      <PageHeader eyebrow="Importar estudios" title="Nueva importación" description="Los archivos quedan privados en tu cuenta. Nada de lo que detectemos es definitivo hasta que lo revises." />
      <Card>
        <CardBody>
          <ImportUploader personId={patientId} />
        </CardBody>
      </Card>
    </>
  );
}
