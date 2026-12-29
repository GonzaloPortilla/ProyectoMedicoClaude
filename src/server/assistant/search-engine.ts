import type { CorpusItem, CorpusKind } from "@/server/assistant/corpus";
import type { DataHint, ParsedQuery } from "@/server/assistant/query";

/**
 * Motor de búsqueda sobre un corpus YA FILTRADO por permisos (ver corpus.ts).
 * Puro y determinístico: mismo corpus + misma consulta → mismos resultados.
 */

const HINT_KINDS: Record<DataHint, CorpusKind[]> = {
  records: ["record"],
  reports: ["report"],
  measurements: ["measurement"],
  medications: ["medication"],
  conditions: ["condition"],
  allergies: ["allergy"],
  vaccinations: ["vaccination"],
  surgeries: ["surgery"],
  hospitalizations: ["hospitalization"],
  family: ["family"],
};

export type SearchHit = { item: CorpusItem; score: number };

function termMatches(item: CorpusItem, group: string[]): number {
  // Coincidencia por palabra (prefijo), para no confundir "eco" con "ecocardiograma" salvo que se pida.
  let best = 0;
  const title = ` ${item.text.slice(0, 200)} `;
  for (const t of group) {
    const re = new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
    if (re.test(item.text)) best = Math.max(best, re.test(title) ? 3 : 1);
  }
  return best;
}

export function searchCorpus(items: CorpusItem[], q: ParsedQuery, limit = 60): SearchHit[] {
  const kinds = new Set(q.hints.flatMap((h) => HINT_KINDS[h]));
  const hasContent = q.terms.length > 0 || q.categories.length > 0 || kinds.size > 0 || q.years.length > 0 || q.months.length > 0 || !!q.since;
  if (!hasContent) return [];

  const hits: SearchHit[] = [];
  for (const item of items) {
    // Tipo de dato pedido ("estudios", "medicación", "valores"…).
    if (kinds.size && !kinds.has(item.kind)) {
      // "análisis de 2025" con hint de estudios también acepta los estudios; las mediciones
      // sólo entran si se pidieron valores o si no se pidió ningún tipo.
      continue;
    }
    // Categoría ("laboratorio", "análisis de sangre").
    if (q.categories.length && !(item.categorySlug && q.categories.includes(item.categorySlug))) continue;
    // Si no se pidió explícitamente valores, una categoría o un año listan estudios, no cada medición.
    if (!kinds.size && item.kind === "measurement" && q.terms.length === 0) continue;
    // Fechas.
    if (q.years.length || q.months.length || q.since) {
      if (!item.date) continue;
      if (q.years.length && !q.years.includes(item.date.getUTCFullYear())) continue;
      if (q.months.length && !q.months.includes(item.date.getUTCMonth() + 1)) continue;
      if (q.since && item.date < q.since) continue;
    }
    let score = 1;
    let ok = true;
    for (const group of q.terms) {
      const m = termMatches(item, group);
      if (!m) {
        ok = false;
        break;
      }
      score += m;
    }
    if (!ok) continue;
    hits.push({ item, score });
  }

  const byDate = (a: SearchHit, b: SearchHit) => (b.item.date?.getTime() ?? 0) - (a.item.date?.getTime() ?? 0);
  if (q.latest || q.recent || q.years.length || q.months.length || q.since || q.terms.length === 0 || q.hints.includes("records")) hits.sort(byDate);
  else hits.sort((a, b) => b.score - a.score || byDate(a, b));
  return hits.slice(0, limit);
}

/** Etiquetas legibles por tipo, para agrupar resultados en la interfaz. */
export const KIND_LABELS: Record<CorpusKind, string> = {
  record: "Estudios y documentos",
  report: "Informes profesionales",
  measurement: "Resultados de laboratorio",
  medication: "Medicación",
  condition: "Antecedentes personales",
  allergy: "Alergias",
  surgery: "Cirugías",
  hospitalization: "Internaciones",
  vaccination: "Vacunas",
  family: "Antecedentes familiares",
};
