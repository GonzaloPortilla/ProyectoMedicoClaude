/**
 * Métricas que el paciente puede ingresar a mano. Los rangos son sólo de PLAUSIBILIDAD (para
 * detectar errores de tipeo, p. ej. 750 kg); no son valores normales ni se usan para interpretar.
 */
export type MetricKey = "WEIGHT" | "BLOOD_PRESSURE" | "HEART_RATE" | "TEMPERATURE" | "GLUCOSE" | "OXYGEN_SATURATION";

export type MetricDef = {
  label: string;
  unit: string;
  min: number;
  max: number;
  decimals: number;
  /** Segundo valor (presión diastólica). */
  second?: { label: string; min: number; max: number };
  firstLabel?: string;
  /** Indicador de laboratorio equivalente (mismo nombre de concepto) para mostrarlos juntos, diferenciados. */
  labKey?: string;
};

export const METRICS: Record<MetricKey, MetricDef> = {
  WEIGHT: { label: "Peso", unit: "kg", min: 1, max: 400, decimals: 1 },
  BLOOD_PRESSURE: { label: "Presión arterial", unit: "mmHg", min: 50, max: 260, decimals: 0, firstLabel: "Sistólica (máxima)", second: { label: "Diastólica (mínima)", min: 30, max: 180 } },
  HEART_RATE: { label: "Frecuencia cardíaca", unit: "lpm", min: 20, max: 250, decimals: 0 },
  TEMPERATURE: { label: "Temperatura", unit: "°C", min: 30, max: 45, decimals: 1 },
  GLUCOSE: { label: "Glucemia", unit: "mg/dL", min: 10, max: 1000, decimals: 0, labKey: "glucose" },
  OXYGEN_SATURATION: { label: "Saturación de oxígeno", unit: "%", min: 50, max: 100, decimals: 0 },
};

export const METRIC_KEYS = Object.keys(METRICS) as MetricKey[];

export const MANUAL_LABEL = "Ingresado manualmente por el paciente";

export function formatMetric(type: MetricKey, value: { toString(): string } | number, value2?: { toString(): string } | number | null) {
  const f = (v: { toString(): string } | number) => String(Number(String(v))).replace(".", ",");
  return value2 !== null && value2 !== undefined ? `${f(value)}/${f(value2)}` : f(value);
}

/** Clave de Evolución para una serie manual: nunca coincide con una clave de laboratorio. */
export const manualKey = (type: MetricKey) => `manual:${type}`;
export const parseManualKey = (key: string): MetricKey | null => {
  const m = /^manual:([A-Z_]+)$/.exec(key);
  return m && (METRIC_KEYS as string[]).includes(m[1]!) ? (m[1] as MetricKey) : null;
};
