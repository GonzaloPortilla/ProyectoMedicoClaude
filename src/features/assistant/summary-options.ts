import { SUMMARY_PERIODS, SUMMARY_SECTIONS, type SummaryOptions, type SummaryPeriod, type SummarySectionKey } from "@/server/assistant/summary";

/** Lee y valida las opciones del resumen (query string o formulario). Valores desconocidos se descartan. */
export function parseSummaryOptions(get: (key: string) => string | null, getAll: (key: string) => string[], validSpecialties: string[]): SummaryOptions {
  const specialty = get("specialty");
  const period = get("period");
  const include = getAll("include").filter((k): k is SummarySectionKey => SUMMARY_SECTIONS.some((s) => s.key === k));
  return {
    specialty: specialty && (specialty === "general" || validSpecialties.includes(specialty)) ? specialty : "general",
    period: SUMMARY_PERIODS.some((p) => p.value === period) ? (period as SummaryPeriod) : "2y",
    include: [...new Set(include)],
  };
}
