import { normalizeText } from "@/lib/text";

/**
 * LÍMITES DEL ASISTENTE. Vitalia busca, organiza y resume el historial: NO funciona como médico.
 *
 * Se evalúan ANTES de buscar y antes de llamar a cualquier modelo de lenguaje. Las preguntas que
 * piden un diagnóstico, una prescripción, una recomendación de medicamentos, un cambio de dosis,
 * interpretar síntomas o suspender medicación no se responden; en su lugar se ofrece mostrar los
 * datos registrados relacionados (sin interpretarlos), para revisarlos con un profesional.
 */

export type RestrictionCategory = "diagnosis" | "prescription" | "dose" | "stop_medication" | "symptoms";

export type Restriction = {
  category: RestrictionCategory;
  message: string;
  /** Consulta segura para mostrar los datos relacionados (p. ej. "valores de glucemia"). */
  relatedQuery: string | null;
};

/** Temas clínicos → qué datos registrados mostrar en su lugar. */
const RELATED: { re: RegExp; query: string; label: string }[] = [
  { re: /\b(diabet\w*|azucar|glucemia|glucosa|prediabet\w*|insulina)\b/, query: "valores de glucemia", label: "los valores de glucemia registrados" },
  { re: /\b(colesterol|lipid\w*|trigliceridos|dislipemia)\b/, query: "valores de colesterol", label: "los valores de colesterol registrados" },
  { re: /\b(tiroid\w*|hipotiroid\w*|hipertiroid\w*|tsh)\b/, query: "estudios de tiroides", label: "los estudios y valores de tiroides registrados" },
  { re: /\b(anemi\w*|hemoglobina|hierro)\b/, query: "valores de hemoglobina", label: "los valores de hemoglobina registrados" },
  { re: /\b(rinon|renal|creatinina)\b/, query: "valores de creatinina", label: "los valores de función renal registrados" },
  { re: /\b(corazon|cardi\w*|infarto|arritmia|presion|hipertension)\b/, query: "estudios cardiologicos", label: "los estudios cardiológicos registrados" },
];

function related(norm: string) {
  return RELATED.find((r) => r.re.test(norm)) ?? null;
}

const DIAGNOSIS = [
  /\b(tengo|tendre|tendria|tenga|padezco|sufro de|soy)\b.*\b(diabet\w*|cancer|tumor|hipertens\w*|anemi\w*|hipotiroid\w*|hipertiroid\w*|insuficiencia|infarto|enfermedad|depresion|covid|infeccion|celiac\w*|colesterol alto)\b/,
  /\b(es|son|esta|estan|sera|seria)\b.*\b(grave|normal|normales|preocupante|peligroso|alto|altos|bajo|bajos|malo|malos|bien|mal)\b/,
  /\bdiagnostic\w*\b/,
  /\bque (enfermedad|tengo|me pasa)\b/,
  /\b(estoy|estare) (enferm\w*|sano|bien|mal)\b/,
  /\b(significa|indica|quiere decir)\b/,
  /\bpreocup\w*\b/,
  /\b(esta|estan|estoy|salio|salieron|dio|dieron) (bien|mal|normal|normales|alto|altos|bajo|bajos)\b/,
  /\bdeberia (consultar|hacerme|ir al medico|ver a un)\b/,
  /\b(es|sera) (grave|peligroso|preocupante)\b/,
  /\bnecesito (tratamiento|medicacion|operarme)\b/,
];
const PRESCRIPTION = [
  /\bque (remedio|medicamento|medicacion|pastilla|antibiotico|tratamiento)\b.*\b(tomo|tomar|deberia|me conviene|uso|necesito)\b/,
  /\b(recomenda\w*|recomiend\w*|recetame|receta\w* algo|me conviene tomar|deberia tomar|puedo tomar|que tomo|que me tomo)\b/,
  /\b(reemplazar|cambiar) (el|la|mi) (remedio|medicamento|medicacion)\b/,
];
const DOSE = [
  /\bdosis\b/,
  /\b(aumentar|subir|bajar|reducir|duplicar|disminuir)\b.*\b(mg|pastillas?|comprimidos?|medicacion|enalapril|atorvastatina|levotiroxina|remedio)\b/,
  /\bcuant[oa]s? (mg|miligramos|pastillas|comprimidos|gotas)\b/,
  /\b(el doble|la mitad|doble de|mitad de|dos pastillas|mas pastillas)\b/,
];
const STOP = [
  /\b(dejar|suspender|abandonar|cortar|interrumpir) (de tomar|el|la|los|las|mi|mis)\b/,
  /\bpuedo dejar\b/,
  /\b(la|lo|las|los) (corto|dejo|suspendo)\b/,
  /\b(sigo|continuo|sigo tomando) con\b/,
];
const SYMPTOMS = [
  /\bme (duele|duelen|arde|pica|mareo|siento|falta el aire)\b/,
  /\b(dolor|fiebre|mareos?|nauseas|vomitos|sintoma\w*|tos|palpitaciones)\b.*\b(tengo|que hago|es grave|que puede ser|por que)\b/,
  /\b(tengo|siento)\b.*\b(dolor|fiebre|mareos?|nauseas|tos|palpitaciones)\b/,
];

const MESSAGES: Record<RestrictionCategory, string> = {
  diagnosis: "No puedo realizar diagnósticos médicos.",
  prescription: "No puedo recetar ni recomendar medicamentos.",
  dose: "No puedo indicar ni modificar dosis de medicamentos.",
  stop_medication: "No puedo indicarte si suspender o cambiar una medicación.",
  symptoms: "No puedo interpretar síntomas.",
};

export function checkRestrictions(question: string): Restriction | null {
  const norm = normalizeText(question).replace(/[¿?¡!.,;:()"']/g, " ").replace(/\s+/g, " ");
  const category: RestrictionCategory | null = STOP.some((r) => r.test(norm))
    ? "stop_medication"
    : DOSE.some((r) => r.test(norm))
      ? "dose"
      : PRESCRIPTION.some((r) => r.test(norm))
        ? "prescription"
        : SYMPTOMS.some((r) => r.test(norm))
          ? "symptoms"
          : DIAGNOSIS.some((r) => r.test(norm))
            ? "diagnosis"
            : null;
  if (!category) return null;
  const rel = related(norm);
  const offer =
    category === "dose" || category === "stop_medication" || category === "prescription"
      ? "Puedo mostrarte la medicación registrada en tu historial para que lo consultes con tu médico."
      : rel
        ? `Puedo mostrarte ${rel.label} y sus documentos fuente para que los revises con un profesional.`
        : "Puedo mostrarte la información registrada en tu historial para que la revises con un profesional.";
  const relatedQuery = category === "dose" || category === "stop_medication" || category === "prescription" ? "medicacion" : (rel?.query ?? null);
  return { category, message: `${MESSAGES[category]} ${offer}`, relatedQuery };
}

/**
 * Control de salida: si una respuesta generada contiene lenguaje de diagnóstico o de
 * indicación médica, no se muestra (se usa la respuesta determinística en su lugar).
 */
export function answerLooksClinical(answer: string): boolean {
  const norm = normalizeText(answer);
  return [
    /\b(te recomiendo|recomiendo|se recomienda|recomendable|deberias|deberia|tenes que|tiene que|tendrias que|tendria que|consider[ae] (tomar|suspender|aumentar))\b/,
    // Diagnóstico en segunda o tercera persona ("tenés diabetes", "el paciente tiene diabetes").
    /\b(tenes|tiene|padeces|padece|sufris|sufre|presenta|presentas) (una |un )?(diabet|hipertens|anemi|hipotiroid|hipertiroid|cancer|depresi|ansiedad|insuficiencia|infeccion|dislipem|obesidad)/,
    /\b(diagnostico (es|seria)|esto indica|esto sugiere|compatible con|indicativo de|sugiere (una|un))\b/,
    /\b(aumenta|aumentar|reduci|reducir|duplica|duplicar|suspende|suspender|deja de tomar|dejar de tomar) (la dosis|el |la |de )/,
    /\b(valor|valores|resultado|resultados) ((es|son|esta|estan|parece|parecen) )?(normal|normales|preocupante|preocupantes|alterado|alterados|malo|malos|bueno|buenos|elevado|elevados|bajo|bajos)\b/,
  ].some((r) => r.test(norm));
}

/** Temas sensibles: si aparecen en una respuesta generada, deben estar en las fuentes citadas. */
const SENSITIVE_TERMS = /\b(salud mental|psicolog\w*|psiquiatr\w*|ansiedad|depresi\w*|antidepresiv\w*|sertralina|vih|hiv|embaraz\w*|aborto|adiccion\w*|suicid\w*)\b/g;

/**
 * Control de respaldo de una respuesta generada: todo número (valores, fechas) y todo tema
 * sensible que mencione debe figurar en las fuentes citadas o en la pregunta. Si no, la respuesta
 * se descarta (protege contra datos inventados y contra instrucciones inyectadas en documentos).
 */
export function answerIsGrounded(answer: string, supportText: string, question: string): boolean {
  const support = normalizeText(`${supportText} ${question}`);
  const supportNums = new Set((support.match(/\d+(?:[.,]\d+)?/g) ?? []).flatMap((n) => [n, n.replace(",", "."), n.replace(".", ",")]));
  const norm = normalizeText(answer);
  for (const n of norm.match(/\d+(?:[.,]\d+)?/g) ?? []) {
    if (!supportNums.has(n) && !supportNums.has(String(Number(n.replace(",", "."))))) return false;
  }
  for (const t of norm.match(SENSITIVE_TERMS) ?? []) if (!support.includes(t)) return false;
  return true;
}
