import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Card, CardBody } from "@/components/ui/card";
import { MedicationForm } from "@/features/medications/components/medication-form";
import { getMedication } from "@/server/medical/medications";
import { listRecords } from "@/server/medical/records";
import { requirePatient } from "@/server/patient/context";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Editar medicación" };

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function EditMedicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { patientId } = await requirePatient("edit");
  const { id } = await params;
  const med = await getMedication(patientId, id);
  if (!med) notFound();
  if (med.source !== "PATIENT") {
    return (
      <>
        <PageHeader eyebrow="Medicación" title={med.name} />
        <Alert tone="info">Esta medicación la cargó un profesional: no se puede editar. Desde la lista podés registrar si la finalizaste o suspendiste.</Alert>
      </>
    );
  }
  const records = await listRecords(patientId, { take: 200 });
  return (
    <>
      <PageHeader eyebrow="Medicación" title={`Editar ${med.name}`} description={med.dosage && !med.doseAmount ? `Dosis registrada anteriormente: «${med.dosage}». Si cargás la dosis y la unidad, reemplaza a ese texto.` : undefined} />
      <Card>
        <CardBody>
          <MedicationForm
            records={records.map((r) => ({ id: r.id, label: `${r.title} — ${formatDate(r.occurredOn)}` }))}
            defaults={{
              id: med.id,
              name: med.name,
              activeIngredient: med.activeIngredient ?? "",
              doseAmount: med.doseAmount ? med.doseAmount.toString().replace(".", ",") : "",
              doseUnit: med.doseUnit ?? "",
              frequency: med.frequency ?? "",
              scheduleTimes: med.scheduleTimes,
              startedOn: iso(med.startedOn),
              endedOn: iso(med.endedOn),
              status: med.status,
              professionalName: med.professionalName ?? "",
              institution: med.institution?.name ?? "",
              reason: med.reason ?? "",
              sourceRecordId: med.sourceRecordId ?? "",
              notes: med.notes ?? "",
            }}
          />
        </CardBody>
      </Card>
    </>
  );
}
