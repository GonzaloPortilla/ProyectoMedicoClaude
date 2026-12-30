import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { ReminderForm } from "@/features/reminders/components/reminder-form";
import { reminderFormOptions } from "@/server/reminders/form-data";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Nuevo recordatorio" };

export default async function NewReminderPage({ searchParams }: { searchParams: Promise<{ medicationId?: string; eventId?: string }> }) {
  const { patientId } = await requirePatient("edit");
  const sp = await searchParams;
  const { medications, events } = await reminderFormOptions(patientId);
  const med = medications.find((m) => m.id === sp.medicationId);
  const ev = events.find((e) => e.id === sp.eventId);
  return (
    <>
      <PageHeader eyebrow="Recordatorios" title="Nuevo recordatorio" description="Elegí qué, cuándo y con qué frecuencia. Podés desactivarlo cuando quieras." />
      <Card>
        <CardBody>
          <ReminderForm
            medications={medications}
            events={events}
            defaults={med ? { type: "MEDICATION", medicationId: med.id, timeOfDay: med.scheduleTimes[0] } : ev ? { type: ev.type, eventId: ev.id, title: ev.title, frequency: "ONCE" } : {}}
          />
        </CardBody>
      </Card>
    </>
  );
}
