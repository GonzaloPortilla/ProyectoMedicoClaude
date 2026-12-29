import "server-only";
import { audit, type AuditContext } from "@/server/audit/log";
import { loadCorpus, type AssistantScope, type CorpusItem } from "@/server/assistant/corpus";
import { parseQuery } from "@/server/assistant/query";
import { KIND_LABELS, searchCorpus } from "@/server/assistant/search-engine";
import { composeAnswer, notFoundMessage } from "@/server/assistant/compose";
import { answerIsGrounded, answerLooksClinical, checkRestrictions } from "@/server/assistant/guardrails";
import { getAnswerModel, type AnswerModel } from "@/server/assistant/model-claude";
import { getDoctorAccess } from "@/server/access/policy";

/**
 * "Preguntale a tu historial" y buscador unificado.
 *
 * Orden de control (siempre en el servidor):
 *   1. Restricciones (diagnóstico, prescripción, dosis, síntomas…) → no se responde.
 *   2. Corpus filtrado por permisos (paciente: lo suyo; médico: sólo lo autorizado y vigente).
 *   3. Búsqueda sobre ese corpus.
 *   4. Redacción: determinística o, si está configurado, Claude con SÓLO los resultados del paso 3.
 *   5. Validación de fuentes: cada respuesta cita datos recuperados; si no, "no encontré".
 *   6. Médico: el acceso se verifica OTRA VEZ antes de entregar (revocación durante la consulta).
 *   7. Auditoría con metadatos (tipo, estado, cantidad de fuentes), nunca el texto de la pregunta.
 */

export type SourceRef = {
  id: string;
  kind: CorpusItem["kind"];
  kindLabel: string;
  title: string;
  date: string | null;
  institution: string | null;
  professional: string | null;
  detail: string | null;
  href: string | null;
};

export type AssistantAnswer = {
  status: "answered" | "not_found" | "restricted" | "denied";
  text: string;
  sources: SourceRef[];
  provider: "local" | "claude";
};

export const MAX_QUESTION = 300;

/**
 * Un médico: el acceso se vuelve a leer de la base en cada consulta (no se confía en un permiso
 * obtenido antes). Revocado o vencido → null. Siempre se usan los permisos vigentes.
 */
async function freshScope(scope: AssistantScope): Promise<AssistantScope | null> {
  if (scope.viewer === "patient") return scope;
  // Siempre con la hora real: `now` sólo ajusta la interpretación de fechas de la consulta.
  const access = await getDoctorAccess(scope.access.doctorUserId, scope.patientId);
  return access ? { viewer: "doctor", patientId: scope.patientId, access } : null;
}

const DENIED: AssistantAnswer = { status: "denied", text: "No tenés un acceso vigente a este paciente.", sources: [], provider: "local" };
const CONTEXT_LIMIT = 25;

export function toSourceRef(i: CorpusItem): SourceRef {
  return {
    id: i.id,
    kind: i.kind,
    kindLabel: KIND_LABELS[i.kind],
    title: i.title,
    date: i.date ? i.date.toISOString().slice(0, 10) : null,
    institution: i.institution,
    professional: i.professional,
    detail: i.kind === "measurement" || i.kind === "medication" || i.kind === "allergy" ? i.detail : null,
    href: i.href,
  };
}

async function record(scope: AssistantScope, actorUserId: string, meta: { kind: string; status: string; resultCount: number; method?: string }, ctx: AuditContext) {
  await audit(
    {
      action: "ASSISTANT_QUERIED",
      actorType: scope.viewer === "patient" ? "PATIENT" : "DOCTOR",
      actorUserId,
      subjectPatientId: scope.patientId,
      resourceType: "PATIENT",
      resourceId: scope.patientId,
      grantId: scope.viewer === "doctor" ? scope.access.grantId : null,
      metadata: meta,
    },
    ctx,
  );
}

/** Texto de respaldo de las fuentes citadas: títulos, valores, referencias, instituciones y fechas. */
function supportText(items: CorpusItem[]): string {
  return items
    .map((i) => {
      const d = i.date;
      const date = d ? `${d.toISOString().slice(0, 10)} ${d.getUTCDate()} ${d.getUTCMonth() + 1} ${d.getUTCFullYear()} ${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCMonth() + 1).padStart(2, "0")}` : "";
      const start = i.startedOn ? `${i.startedOn.getUTCDate()} ${i.startedOn.getUTCMonth() + 1} ${i.startedOn.getUTCFullYear()}` : "";
      return [i.title, i.detail, i.value, i.unit, i.reference, i.institution, i.professional, i.specialty, i.categoryName, date, start, i.text].filter(Boolean).join(" ");
    })
    .join(" ");
}

export async function askAssistant(
  requested: AssistantScope,
  question: string,
  opts: { actorUserId: string; ctx?: AuditContext; model?: AnswerModel | null; now?: Date },
): Promise<AssistantAnswer> {
  const scope = await freshScope(requested);
  if (!scope) return DENIED;
  const q = question.trim().slice(0, MAX_QUESTION);
  const ctx = opts.ctx ?? {};
  const corpus = await loadCorpus(scope);

  // 1. Límites: no diagnosticar, no prescribir, no interpretar.
  const restriction = checkRestrictions(q);
  if (restriction) {
    const related = restriction.relatedQuery ? searchCorpus(corpus, parseQuery(restriction.relatedQuery, opts.now)).slice(0, 8) : [];
    await record(scope, opts.actorUserId, { kind: "question", status: `restricted:${restriction.category}`, resultCount: related.length }, ctx);
    return { status: "restricted", text: restriction.message, sources: related.map((h) => toSourceRef(h.item)), provider: "local" };
  }

  // 2–3. Recuperación sobre datos autorizados.
  const parsed = parseQuery(q, opts.now);
  const hits = searchCorpus(corpus, parsed);
  if (!hits.length) {
    await record(scope, opts.actorUserId, { kind: "question", status: "not_found", resultCount: 0 }, ctx);
    return { status: "not_found", text: notFoundMessage(scope.viewer), sources: [], provider: "local" };
  }

  // 4. Redacción.
  const local = composeAnswer(parsed, hits, scope.viewer);
  let result: AssistantAnswer = { status: local.status, text: local.text, sources: local.sources.map(toSourceRef), provider: "local" };
  const model = opts.model === undefined ? await getAnswerModel() : opts.model;
  if (model) {
    const items = hits.slice(0, CONTEXT_LIMIT).map((h) => h.item);
    const out = await model.answer({ question: q, viewer: scope.viewer, items });
    if (out) {
      // 5. Sólo referencias que el servidor envió; sin fuentes válidas no hay respuesta.
      const cited = [...new Set(out.sourceRefs)].map((ref) => /^S(\d+)$/.exec(ref)).filter(Boolean).map((m) => items[Number(m![1]) - 1]).filter((x): x is CorpusItem => !!x);
      if (out.status === "not_found") {
        result = { status: "not_found", text: notFoundMessage(scope.viewer), sources: [], provider: "claude" };
      } else if (cited.length && !answerLooksClinical(out.answer) && answerIsGrounded(out.answer, supportText(cited), q)) {
        result = { status: "answered", text: out.answer, sources: cited.map(toSourceRef), provider: "claude" };
      }
    }
  }

  // 6. Segunda verificación ANTES DE ENTREGAR: si el acceso se revocó o venció mientras se
  // buscaba o redactaba (p. ej. durante la llamada al modelo), no se devuelve nada.
  if (scope.viewer === "doctor" && !(await freshScope(scope))) {
    await record(scope, opts.actorUserId, { kind: "question", status: "denied_before_delivery", resultCount: 0 }, ctx);
    return DENIED;
  }
  await record(scope, opts.actorUserId, { kind: "question", status: result.status, resultCount: result.sources.length, method: result.provider }, ctx);
  return result;
}

export type SearchGroup = { kind: CorpusItem["kind"]; label: string; items: SourceRef[] };

/** Buscador unificado: resultados agrupados por tipo de dato, sobre el corpus autorizado. */
export async function searchUnified(requested: AssistantScope, query: string, opts: { actorUserId: string; ctx?: AuditContext; now?: Date }) {
  const q = query.trim().slice(0, 100);
  if (q.length < 2) return null;
  const scope = await freshScope(requested);
  if (!scope) return null;
  const parsed = parseQuery(q, opts.now);
  const hits = searchCorpus(await loadCorpus(scope), parsed, 120);
  const groups = new Map<CorpusItem["kind"], SearchGroup>();
  for (const { item } of hits) {
    const g = groups.get(item.kind) ?? { kind: item.kind, label: KIND_LABELS[item.kind], items: [] };
    if (g.items.length < 25) g.items.push(toSourceRef(item));
    groups.set(item.kind, g);
  }
  // Segunda verificación antes de entregar los resultados.
  if (scope.viewer === "doctor" && !(await freshScope(scope))) return null;
  // Una búsqueda de un médico es un acceso a datos del paciente: queda registrada.
  if (scope.viewer === "doctor") await record(scope, opts.actorUserId, { kind: "search", status: hits.length ? "answered" : "not_found", resultCount: hits.length }, opts.ctx ?? {});
  return { query: q, total: hits.length, groups: [...groups.values()] };
}
