import type { DataSource } from "@/generated/prisma/enums";
import { Badge } from "@/components/ui/badge";

export const SOURCE_LABELS: Record<DataSource, string> = {
  PATIENT: "Cargado por vos",
  DOCTOR: "Cargado por un médico",
  SYSTEM: "Generado por el sistema",
  DOCUMENT: "Extraído de un documento",
  INSTITUTION: "Importado de una institución",
};

/** Procedencia con la redacción de la Fase 9 (medicación, métricas): quién aportó el dato. */
export const ORIGIN_LABELS: Record<DataSource, string> = {
  PATIENT: "Declarado por el paciente",
  DOCTOR: "Indicado por un médico",
  SYSTEM: "Generado por el sistema",
  DOCUMENT: "Extraído de documento",
  INSTITUTION: "Importado de institución",
};

const SHORT: Record<DataSource, string> = { PATIENT: "Paciente", DOCTOR: "Médico", SYSTEM: "Sistema", DOCUMENT: "Documento", INSTITUTION: "Institución" };
const TONES = { PATIENT: "neutral", DOCTOR: "violet", SYSTEM: "blue", DOCUMENT: "blue", INSTITUTION: "brand" } as const;

/** Indica el origen de cada dato médico (quién lo creó). */
export function SourceBadge({ source, long = false }: { source: DataSource; long?: boolean }) {
  return (
    <Badge tone={TONES[source]} title={SOURCE_LABELS[source]}>
      {long ? SOURCE_LABELS[source] : SHORT[source]}
    </Badge>
  );
}

/** Badge con la redacción de procedencia ("Declarado por el paciente", "Indicado por un médico"…). */
export function OriginBadge({ source }: { source: DataSource }) {
  return <Badge tone={TONES[source]}>{ORIGIN_LABELS[source]}</Badge>;
}
