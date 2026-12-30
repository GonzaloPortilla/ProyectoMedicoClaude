import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { MedicationForm } from "@/features/medications/components/medication-form";
import { listRecords } from "@/server/medical/records";
import { requirePatient } from "@/server/patient/context";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Agregar medicación" };

export default async function NewMedicationPage() {
  const { patientId } = await requirePatient("edit");
  const records = await listRecords(patientId, { take: 200 });
  return (
    <>
      <PageHeader eyebrow="Medicación" title="Agregar medicación" description="Registrá lo que te indicaron. Sólo es obligatorio el nombre." />
      <Card>
        <CardBody>
          <MedicationForm records={records.map((r) => ({ id: r.id, label: `${r.title} — ${formatDate(r.occurredOn)}` }))} />
        </CardBody>
      </Card>
    </>
  );
}
