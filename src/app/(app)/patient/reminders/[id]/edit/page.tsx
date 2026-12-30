import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { ReminderForm } from "@/features/reminders/components/reminder-form";
import { reminderFormOptions } from "@/server/reminders/form-data";
import { getReminder } from "@/server/reminders/service";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Editar recordatorio" };

const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export default async function EditReminderPage({ params }: { params: Promise<{ id: string }> }) {
  const { patientId } = await requirePatient("edit");
  const { id } = await params;
  const r = await getReminder(patientId, id);
  if (!r) notFound();
  const { medications, events } = await reminderFormOptions(patientId);
  return (
    <>
      <PageHeader eyebrow="Recordatorios" title="Editar recordatorio" />
      <Card>
        <CardBody>
          <ReminderForm
            medications={medications}
            events={events}
            defaults={{ id: r.id, type: r.type, title: r.title, note: r.note ?? "", medicationId: r.medicationId ?? "", eventId: r.eventId ?? "", frequency: r.frequency, timeOfDay: r.timeOfDay, daysOfWeek: r.daysOfWeek, dayOfMonth: r.dayOfMonth ? String(r.dayOfMonth) : "", startDate: iso(r.startDate), endDate: iso(r.endDate) }}
          />
        </CardBody>
      </Card>
    </>
  );
}
