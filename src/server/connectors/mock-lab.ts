import type { ExternalBundle, HealthDataConnector } from "@/server/connectors/types";

/**
 * Laboratorio SIMULADO para desarrollo y pruebas. Datos ficticios y deterministas.
 * `version` permite simular un informe corregido por el laboratorio.
 */
export function mockLabConnector(opts: { version?: string; extraItem?: boolean } = {}): HealthDataConnector {
  return {
    id: "mock-lab",
    kind: "LABORATORY",
    displayName: "Laboratorio Demo (simulado)",
    mock: true,
    async fetch({ patientRef }): Promise<ExternalBundle> {
      const v = opts.version ?? "1";
      const items: ExternalBundle["items"] = [
        {
          kind: "LAB_REPORT",
          externalId: `LAB-${patientRef}-0001`,
          version: v,
          title: "Perfil lipídico y glucemia",
          occurredOn: "2026-11-20",
          professional: { name: "Bioq. Ana Demo", licenseNumber: "MP 9999", jurisdiction: "AR-C" },
          results: [
            { name: "Glucosa", value: v === "1" ? "96" : "98", unit: "mg/dL", refLow: 70, refHigh: 110, loinc: "2345-7" },
            { name: "Colesterol total", value: "188", unit: "mg/dL", refHigh: 200, loinc: "2093-3" },
            { name: "Triglicéridos", value: "121", unit: "mg/dL", refHigh: 150, loinc: "2571-8" },
          ],
        },
      ];
      if (opts.extraItem)
        items.push({ kind: "LAB_REPORT", externalId: `LAB-${patientRef}-0002`, version: "1", title: "TSH", occurredOn: "2026-12-01", results: [{ name: "TSH", value: "2.1", unit: "µUI/mL", refLow: 0.4, refHigh: 4.5 }] });
      return { connectorId: "mock-lab", organization: { name: "Laboratorio Demo Central", type: "LABORATORY", externalId: "DEMO-LAB-001" }, fetchedAt: new Date().toISOString(), items };
    },
  };
}

/** Registro de conectores disponibles. Sólo simulados; nunca en producción. */
export function availableConnectors(): HealthDataConnector[] {
  if (process.env.NODE_ENV === "production" && process.env.CONNECTORS_MOCK_ENABLED !== "true") return [];
  return [mockLabConnector()];
}
