import { normalizeText } from "@/lib/text";

/**
 * Interpretación de consultas en lenguaje natural (español rioplatense), sin IA:
 * "último electrocardiograma", "análisis que me hice en 2025", "laboratorio octubre",
 * "consultas con Juan Pérez", "últimos valores de colesterol"…
 *
 * Devuelve términos de contenido (con sinónimos), filtros de fecha, el tipo de dato buscado
 * y si se pide lo más reciente. Es puro: se testea sin base de datos.
 */

export type DataHint = "records" | "reports" | "measurements" | "medications" | "conditions" | "allergies" | "vaccinations" | "surgeries" | "hospitalizations" | "family";

export type ParsedQuery = {
  raw: string;
  /** Grupos de términos: cada grupo debe coincidir (por alguno de sus sinónimos). */
  terms: string[][];
  categories: string[];
  hints: DataHint[];
  years: number[];
  months: number[];
  since: Date | null;
  latest: boolean;
  /** "últimos": varios, ordenados del más reciente al más antiguo. */
  recent: boolean;
  startedQuestion: boolean;
  whenQuestion: boolean;
};

const MONTHS: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};

const STOPWORDS = new Set(
  ("a al algo algun alguna algunos ante con cual cuales cuando cuanto de del desde dame decime donde durante el en entre era es esa ese esta este esto fue fueron " +
    "hay hace hecho hice hizo la las le les lo los me mi mis mostrame muestrame mostrar ver necesito para por que quiero saber se segun sobre su sus te tengo " +
    "todo todos toda todas tu tus un una uno unos unas y o hasta registrado registrados registrada registradas cargado cargados tuve tuvo hicieron realice " +
    "realizado realizados historial mio mia empece empezo comence tomar tomo tomando paciente tiene tuvo hecha hechos fecha ano anos mes meses ultimo ultima " +
    "ultimos ultimas reciente recientes mas cuantos cuantas buscar busca encontrar listar lista").split(" "),
);

/** Palabras que indican qué tipo de dato se busca (y se consumen como término). */
const HINT_WORDS: Record<string, { hints?: DataHint[]; categories?: string[] }> = {
  estudio: { hints: ["records", "reports"] },
  estudios: { hints: ["records", "reports"] },
  documento: { hints: ["records", "reports"] },
  documentos: { hints: ["records", "reports"] },
  informe: { hints: ["reports"] },
  informes: { hints: ["reports"] },
  consulta: { hints: ["records", "reports"] },
  consultas: { hints: ["records", "reports"] },
  analisis: { categories: ["laboratorio"] },
  laboratorio: { categories: ["laboratorio"] },
  laboratorios: { categories: ["laboratorio"] },
  sangre: { categories: ["laboratorio"] },
  medicamento: { hints: ["medications"] },
  medicamentos: { hints: ["medications"] },
  medicacion: { hints: ["medications"] },
  medicaciones: { hints: ["medications"] },
  remedios: { hints: ["medications"] },
  pastillas: { hints: ["medications"] },
  alergia: { hints: ["allergies"] },
  alergias: { hints: ["allergies"] },
  antecedente: { hints: ["conditions", "family"] },
  antecedentes: { hints: ["conditions", "family"] },
  condiciones: { hints: ["conditions"] },
  enfermedades: { hints: ["conditions"] },
  vacuna: { hints: ["vaccinations"] },
  vacunas: { hints: ["vaccinations"] },
  cirugia: { hints: ["surgeries"] },
  cirugias: { hints: ["surgeries"] },
  operacion: { hints: ["surgeries"] },
  operaciones: { hints: ["surgeries"] },
  internacion: { hints: ["hospitalizations"] },
  internaciones: { hints: ["hospitalizations"] },
  valor: { hints: ["measurements"] },
  valores: { hints: ["measurements"] },
  resultado: { hints: ["measurements"] },
  resultados: { hints: ["measurements"] },
  parametro: { hints: ["measurements"] },
  parametros: { hints: ["measurements"] },
  familiares: { hints: ["family"] },
};

/** Sinónimos y términos relacionados (todos normalizados). */
const SYNONYMS: Record<string, string[]> = {
  tiroides: ["tiroides", "tiroideo", "tiroidea", "tsh", "t4", "tiroxina", "levotiroxina", "hipotiroidismo", "endocrinologia"],
  tiroideo: ["tiroides", "tsh", "t4", "endocrinologia"],
  corazon: ["cardiologia", "cardiologico", "corazon", "electrocardiograma", "ecocardiograma", "holter", "ergometria"],
  cardiologico: ["cardiologia", "cardiologico", "electrocardiograma", "holter", "ergometria"],
  cardiologicos: ["cardiologia", "cardiologico", "electrocardiograma", "holter", "ergometria"],
  cardiologia: ["cardiologia", "cardiologico"],
  electrocardiograma: ["electrocardiograma", "ecg", "electro"],
  electro: ["electrocardiograma", "ecg"],
  ecg: ["electrocardiograma", "ecg"],
  colesterol: ["colesterol", "hdl", "ldl", "lipidico", "trigliceridos"],
  lipidos: ["colesterol", "hdl", "ldl", "lipidico", "trigliceridos"],
  azucar: ["glucemia", "glucosa", "hba1c"],
  glucosa: ["glucemia", "glucosa"],
  glucemia: ["glucemia", "glucosa"],
  radiografia: ["radiografia", "rx"],
  placa: ["radiografia", "rx"],
  ecografia: ["ecografia", "eco"],
  presion: ["hipertension", "presion", "enalapril", "cardiologia"],
  hemograma: ["hemograma", "hemoglobina", "hematocrito", "globulos", "plaquetas"],
  rinon: ["creatinina", "urea", "renal"],
  renal: ["creatinina", "urea", "renal"],
};

export function parseQuery(input: string, now: Date = new Date()): ParsedQuery {
  const raw = input.trim().slice(0, 300);
  const norm = normalizeText(raw).replace(/[¿?¡!.,;:()"']/g, " ");
  const words = norm.split(/\s+/).filter(Boolean);

  const years = new Set<number>();
  const months = new Set<number>();
  const hints = new Set<DataHint>();
  const categories = new Set<string>();
  const terms: string[][] = [];
  let since: Date | null = null;

  const latest = /\b(ultimo|ultima|mas reciente|reciente)\b/.test(norm) && !/\bultim[oa]s\b/.test(norm);
  const recent = /\bultim[oa]s\b|\brecientes\b/.test(norm);
  const startedQuestion = /\b(empece|empezo|comence|comenzo|inicie|desde cuando)\b/.test(norm);
  const whenQuestion = /\bcuando\b/.test(norm);

  // Períodos relativos.
  const lastN = /ultim[oa]s (\d{1,2}) (anos|meses)/.exec(norm);
  if (lastN) {
    const n = Number(lastN[1]);
    since = new Date(now);
    if (lastN[2] === "anos") since.setUTCFullYear(since.getUTCFullYear() - n);
    else since.setUTCMonth(since.getUTCMonth() - n);
  } else if (/\b(ultimo ano|este ultimo ano)\b/.test(norm)) {
    since = new Date(now);
    since.setUTCFullYear(since.getUTCFullYear() - 1);
  }
  if (/\beste ano\b/.test(norm)) years.add(now.getUTCFullYear());
  if (/\bano pasado\b/.test(norm)) years.add(now.getUTCFullYear() - 1);

  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (/^(19|20)\d{2}$/.test(w)) {
      years.add(Number(w));
      continue;
    }
    if (MONTHS[w]) {
      months.add(MONTHS[w]!);
      continue;
    }
    if (/^\d+$/.test(w)) continue;
    const hint = HINT_WORDS[w];
    if (hint) {
      hint.hints?.forEach((h) => hints.add(h));
      hint.categories?.forEach((c) => categories.add(c));
      continue;
    }
    if (STOPWORDS.has(w) || w.length < 2) continue;
    terms.push(SYNONYMS[w] ?? [w]);
  }

  return { raw, terms, categories: [...categories], hints: [...hints], years: [...years], months: [...months], since, latest, recent, startedQuestion, whenQuestion };
}
