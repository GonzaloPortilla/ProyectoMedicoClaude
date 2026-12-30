import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { EventForm } from "@/features/calendar/components/event-form";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Agregar a la agenda" };

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  await requirePatient("edit");
  const { tipo } = await searchParams;
  return (
    <>
      <PageHeader eyebrow="Agenda" title="Agregar a la agenda" description="Una consulta, un estudio programado o un próximo control." />
      <Card>
        <CardBody>
          <EventForm initialType={tipo && ["APPOINTMENT", "STUDY", "CHECKUP"].includes(tipo) ? tipo : undefined} />
        </CardBody>
      </Card>
    </>
  );
}
