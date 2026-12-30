/** Textos de medicación (puros: los usan servidor y cliente). */
export type MedicationStatusKey = "ACTIVE" | "COMPLETED" | "SUSPENDED" | "HISTORICAL";

export const MEDICATION_STATUS_LABELS: Record<MedicationStatusKey, string> = {
  ACTIVE: "Actual",
  COMPLETED: "Finalizado",
  SUSPENDED: "Suspendido",
  HISTORICAL: "Histórico",
};

export const MEDICATION_STATUS_TONES = { ACTIVE: "brand", COMPLETED: "blue", SUSPENDED: "amber", HISTORICAL: "neutral" } as const;

export const DOSE_UNITS = ["mg", "g", "mcg", "UI", "ml", "gotas", "comprimido(s)", "cápsula(s)", "puff(s)", "sobre(s)", "aplicación(es)"] as const;

type DoseLike = { doseAmount?: { toString(): string } | string | number | null; doseUnit?: string | null; dosage?: string | null };

/** "10 mg" (dosis estructurada) o el texto libre anterior. */
export function medicationDose(m: DoseLike): string | null {
  if (m.doseAmount !== null && m.doseAmount !== undefined && String(m.doseAmount) !== "") {
    const n = String(m.doseAmount).replace(/\.0+$|(\.\d*?)0+$/, "$1").replace(".", ",");
    return m.doseUnit ? `${n} ${m.doseUnit}` : n;
  }
  return m.dosage ?? null;
}

/** "Enalapril 10 mg · Cada 12 horas · 09:00 y 21:00". Sólo repite lo cargado. */
export function medicationDetail(m: DoseLike & { frequency?: string | null; scheduleTimes?: string[] | null }): string | null {
  const times = m.scheduleTimes?.length ? m.scheduleTimes.join(" y ") : null;
  return [medicationDose(m), m.frequency, times].filter(Boolean).join(" · ") || null;
}
