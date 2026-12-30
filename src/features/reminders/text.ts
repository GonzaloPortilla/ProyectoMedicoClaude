/**
 * Textos de los recordatorios: plantillas fijas con los datos que cargó el paciente.
 * Recuerdan, nunca indican: no hay frases como "tomá otra dosis" ni "dejá de tomarlo".
 */
export type ReminderTextInput = {
  type: "MEDICATION" | "APPOINTMENT" | "STUDY" | "CHECKUP";
  title: string;
  timeOfDay: string;
  medication?: { name: string; doseAmount: string | null; doseUnit: string | null; dosage: string | null } | null;
  eventWhen?: string | null;
};

export function reminderText(r: ReminderTextInput): string {
  if (r.type === "MEDICATION" && r.medication) {
    const dose = r.medication.doseAmount ? `${r.medication.doseAmount.replace(".", ",")}${r.medication.doseUnit ? ` ${r.medication.doseUnit}` : ""}` : r.medication.dosage;
    return `${r.medication.name}${dose ? ` ${dose}` : ""} — ${r.timeOfDay}`;
  }
  const when = r.eventWhen ? ` — ${r.eventWhen}` : "";
  if (r.type === "APPOINTMENT") return `Consulta: ${r.title}${when}`;
  if (r.type === "STUDY") return `Estudio programado: ${r.title}${when}`;
  if (r.type === "CHECKUP") return `Control: ${r.title}${when}`;
  return `${r.title} — ${r.timeOfDay}`;
}
