import type { OrganizationType } from "@/generated/prisma/enums";

/**
 * CAPA CONCEPTUAL DE CONECTORES (Fase 10).
 *
 * Un `HealthDataConnector` trae información de un sistema externo (laboratorio, hospital,
 * clínica, servidor FHIR, otra plataforma) y la entrega en un formato NEUTRAL
 * (`ExternalBundle`). La ingesta (`ingest.ts`) es la única que escribe en la base y siempre:
 * - conserva institución de origen, ID externo, fecha de importación, versión y documento fuente;
 * - deja los resultados PENDIENTES de revisión (nunca se confirman solos);
 * - registra la procedencia (ExternalReference + auditoría);
 * - es idempotente: importar dos veces lo mismo no duplica nada.
 *
 * HOY SÓLO EXISTEN CONECTORES SIMULADOS (mocks internos). No hay integraciones reales.
 */

export type ConnectorKind = "LABORATORY" | "HOSPITAL" | "CLINIC" | "FHIR_SERVER" | "EXTERNAL_PLATFORM";

export type ExternalResult = {
  name: string;
  value: string;
  unit?: string | null;
  refLow?: number | null;
  refHigh?: number | null;
  refText?: string | null;
  /** Código LOINC informado por el sistema de origen (si lo trae). */
  loinc?: string | null;
};

export type ExternalItem = {
  kind: "LAB_REPORT";
  externalId: string;
  /** Versión del sistema de origen (p. ej. un informe corregido tiene versión 2). */
  version: string;
  title: string;
  occurredOn: string; // YYYY-MM-DD
  professional?: { name: string; licenseNumber?: string | null; jurisdiction?: string | null } | null;
  results: ExternalResult[];
};

export type ExternalBundle = {
  connectorId: string;
  organization: { name: string; type: OrganizationType; externalId: string };
  fetchedAt: string;
  items: ExternalItem[];
};

export interface HealthDataConnector {
  readonly id: string;
  readonly kind: ConnectorKind;
  readonly displayName: string;
  /** true = simulado. Los conectores simulados nunca corren en producción. */
  readonly mock: boolean;
  /**
   * Trae la información de UNA persona. `patientRef` es el identificador que el sistema
   * externo conoce (a futuro: vinculado con consentimiento explícito, nunca adivinado).
   */
  fetch(request: { patientRef: string; since?: Date }): Promise<ExternalBundle>;
}
