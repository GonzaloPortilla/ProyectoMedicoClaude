import type { CorpusItem } from "@/server/assistant/corpus";
import type { ParsedQuery } from "@/server/assistant/query";
import type { SearchHit } from "@/server/assistant/search-engine";

/**
 * Redacción DETERMINÍSTICA de respuestas a partir de los resultados recuperados.
 * Sólo usa datos del historial (nunca conocimiento general) y siempre devuelve las fuentes
 * en las que se basa. Es el proveedor por defecto y el respaldo si un modelo externo falla.
 */

export type Viewer = "patient" | "doctor";

export type ComposedAnswer = {
  status: "answered" | "not_found";
  text: string;
  sources: CorpusItem[];
};

export function notFoundMessage(viewer: Viewer) {
  return viewer === "patient" ? "No encontré esa información en tu historial." : "No encontré esa información entre los datos que el paciente compartió con vos.";
}

const longDate = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
export const fmtLong = (d: Date) => longDate.format(d);
export const fmtShort = (d: Date) => shortDate.format(d);

const KIND_NOUN: Record<string, [string, string]> = {
  record: ["estudio", "estudios"],
  report: ["informe", "informes"],
  medication: ["medicación", "medicaciones"],
  condition: ["antecedente", "antecedentes"],
  allergy: ["alergia", "alergias"],
  surgery: ["cirugía", "cirugías"],
  hospitalization: ["internación", "internaciones"],
  vaccination: ["vacuna", "vacunas"],
  family: ["antecedente familiar", "antecedentes familiares"],
};

function possessive(viewer: Viewer) {
  return viewer === "patient" ? { your: "Tu", yours: "tus", reg: "registrado" } : { your: "El", yours: "los", reg: "registrado del paciente" };
}

function describe(item: CorpusItem, withDate = true): string {
  const parts = [`«${item.title}»`];
  if (item.institution) parts.push(item.institution);
  if (withDate && item.date) parts.push(fmtLong(item.date));
  return parts.join(", ");
}

function periodLabel(q: ParsedQuery): string {
  const bits: string[] = [];
  if (q.months.length === 1) bits.push(`de ${["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][q.months[0]! - 1]}`);
  if (q.years.length === 1) bits.push(q.months.length ? `${q.years[0]}` : `de ${q.years[0]}`);
  if (q.since && !q.years.length) bits.push(`desde el ${fmtLong(q.since)}`);
  return bits.length ? ` ${bits.join(" ")}` : "";
}

function measurementAnswer(hits: SearchHit[], viewer: Viewer): ComposedAnswer {
  const byConcept = new Map<string, CorpusItem[]>();
  for (const { item } of hits) {
    if (item.kind !== "measurement" || !item.conceptKey) continue;
    const list = byConcept.get(item.conceptKey) ?? [];
    if (list.length < 4) list.push(item);
    byConcept.set(item.conceptKey, list);
  }
  const groups = [...byConcept.values()].slice(0, 4);
  const lines = groups.map((list) => {
    const name = list[0]!.title;
    const values = list.map((m) => `${m.detail} (${fmtShort(m.date!)})`).join(", ");
    return `• ${name}: ${values}.`;
  });
  const intro = viewer === "patient" ? "Estos son tus últimos valores registrados (del más reciente al más antiguo):" : "Estos son los últimos valores registrados (del más reciente al más antiguo):";
  return {
    status: "answered",
    text: `${intro}\n${lines.join("\n")}\nLos valores salen de los estudios confirmados que se listan como fuente. No se interpretan.`,
    sources: groups.flat(),
  };
}

export function composeAnswer(q: ParsedQuery, hits: SearchHit[], viewer: Viewer): ComposedAnswer {
  if (!hits.length) return { status: "not_found", text: notFoundMessage(viewer), sources: [] };
  const p = possessive(viewer);


  // "¿Cuándo empecé a tomar atorvastatina?"
  if (q.startedQuestion) {
    const med = hits.find((h) => h.item.kind === "medication")?.item;
    if (med) {
      const related = hits.filter((h) => h.item.id !== med.id && h.item.kind !== "measurement").slice(0, 3).map((h) => h.item);
      const text = med.startedOn
        ? `${viewer === "patient" ? "Según tu historial, empezaste" : "Según el historial, el paciente empezó"} a tomar ${med.title}${med.detail ? ` (${med.detail})` : ""} el ${fmtLong(med.startedOn)}.`
        : `${med.title} figura en la medicación registrada, pero no tiene fecha de inicio cargada.`;
      const state = med.status && med.status !== "ACTIVE" ? ` Figura como ${med.status === "COMPLETED" ? "finalizada" : med.status === "SUSPENDED" ? "suspendida" : "histórica"}${med.endedOn ? ` desde el ${fmtLong(med.endedOn)}` : ""}.` : "";
      const extra = related.length ? `\nTambién aparece en: ${related.map((r) => describe(r)).join("; ")}.` : "";
      return { status: "answered", text: text + state + extra, sources: [med, ...related] };
    }
  }

  // Valores de laboratorio ("últimos valores de colesterol", "glucemia").
  const measurementHits = hits.filter((h) => h.item.kind === "measurement");
  if (measurementHits.length && (q.hints.includes("measurements") || measurementHits.length === hits.length || (measurementHits[0] === hits[0] && !q.hints.length && !q.categories.length))) {
    return measurementAnswer(measurementHits, viewer);
  }

  const listable = hits.filter((h) => h.item.kind !== "measurement").map((h) => h.item);
  if (!listable.length) return measurementAnswer(measurementHits, viewer);

  // "¿Cuándo fue mi último análisis de sangre?" / "último electrocardiograma"
  if (q.latest || (q.whenQuestion && listable.length >= 1 && !q.years.length)) {
    const item = listable[0]!;
    const noun =
      q.categories.includes("laboratorio") && (item.kind === "record" || item.kind === "report")
        ? /sangre/.test(q.raw.toLowerCase())
          ? "análisis de sangre"
          : "análisis de laboratorio"
        : null;
    const subject = noun ? `${p.your} último ${noun} ${p.reg}` : `El registro más reciente que encontré`;
    const when = item.date ? `es del ${fmtLong(item.date)}` : "no tiene fecha";
    return {
      status: "answered",
      text: `${subject} ${when}: ${describe(item, false)}.`,
      sources: [item],
    };
  }

  // Listados ("¿Qué estudios cardiológicos tengo?", "estudios 2025", "atorvastatina").
  const shown = listable.slice(0, 10);
  const kinds = new Set(shown.map((i) => i.kind));
  const nounPair = kinds.size === 1 ? KIND_NOUN[[...kinds][0]!] : null;
  const count = listable.length;
  const noun = nounPair ? (count === 1 ? nounPair[0] : nounPair[1]) : count === 1 ? "registro" : "registros";
  const header = `Encontré ${count} ${noun}${periodLabel(q)}${viewer === "patient" ? " en tu historial" : ""}:`;
  const lines = shown.map((i) => `• ${i.title}${i.date ? ` — ${fmtShort(i.date)}` : ""}${i.institution ? ` · ${i.institution}` : ""}${i.kind === "medication" && i.detail ? ` · ${i.detail}` : ""}`);
  const more = count > shown.length ? `\n… y ${count - shown.length} más.` : "";
  return { status: "answered", text: `${header}\n${lines.join("\n")}${more}`, sources: shown };
}
