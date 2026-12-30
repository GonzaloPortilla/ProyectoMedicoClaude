import { Badge } from "@/components/ui/badge";
import { OriginBadge } from "@/components/status/source-badge";
import type { DataSource } from "@/generated/prisma/enums";
import { MEDICATION_STATUS_LABELS, MEDICATION_STATUS_TONES, medicationDetail, type MedicationStatusKey } from "@/features/medications/format";
import { formatDate } from "@/lib/utils";

export type MedicationRow = {
  id: string;
  name: string;
  activeIngredient?: string | null;
  doseAmount?: { toString(): string } | null;
  doseUnit?: string | null;
  dosage?: string | null;
  frequency?: string | null;
  scheduleTimes?: string[];
  startedOn?: Date | null;
  endedOn?: Date | null;
  status: MedicationStatusKey;
  source: DataSource;
  reason?: string | null;
  professionalName?: string | null;
  institution?: { name: string } | null;
};

/** Medicación con estado y procedencia, actual primero (vista del médico y del invitado). */
export function MedicationList({ items }: { items: MedicationRow[] }) {
  if (!items.length) return <p className="text-sm text-muted">Sin datos cargados.</p>;
  const order: MedicationStatusKey[] = ["ACTIVE", "SUSPENDED", "COMPLETED", "HISTORICAL"];
  const sorted = [...items].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return (
    <ul className="divide-y divide-line">
      {sorted.map((m) => (
        <li key={m.id} className="py-2.5 first:pt-0 last:pb-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
            {m.name}
            {m.activeIngredient ? <span className="font-normal text-muted">({m.activeIngredient})</span> : null}
            <Badge tone={MEDICATION_STATUS_TONES[m.status]}>{MEDICATION_STATUS_LABELS[m.status]}</Badge>
            <OriginBadge source={m.source} />
          </p>
          {medicationDetail(m) ? <p className="text-[13px] text-ink-soft">{medicationDetail(m)}</p> : null}
          <p className="text-[13px] text-muted">
            {[
              m.startedOn && `Desde ${formatDate(m.startedOn)}`,
              m.endedOn && `${m.status === "ACTIVE" ? "Hasta (previsto)" : "Hasta"} ${formatDate(m.endedOn)}`,
              m.reason && `Motivo: ${m.reason}`,
              m.professionalName,
              m.institution?.name,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}
