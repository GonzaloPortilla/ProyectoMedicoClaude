/**
 * Fase 7 — Lógica pura del asistente: interpretación de consultas, límites (no diagnosticar,
 * no recetar…), búsqueda sobre un corpus, redacción con fuentes y contexto enviado al modelo.
 */
import { describe, expect, it } from "vitest";
import { parseQuery } from "@/server/assistant/query";
import { searchCorpus } from "@/server/assistant/search-engine";
import { composeAnswer, notFoundMessage } from "@/server/assistant/compose";
import { answerLooksClinical, checkRestrictions } from "@/server/assistant/guardrails";
import { buildContext } from "@/server/assistant/model-claude";
import { summaryToPdf } from "@/server/assistant/summary-pdf";
import type { CorpusItem } from "@/server/assistant/corpus";

const NOW = new Date("2026-12-01T12:00:00Z");
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const item = (p: Partial<CorpusItem> & Pick<CorpusItem, "id" | "kind" | "title" | "text">): CorpusItem => ({
  date: null, categorySlug: null, categoryName: null, specialty: null, institution: null, professional: null, detail: null, href: `/x/${p.id}`, origin: "patient", ...p,
});

const CORPUS: CorpusItem[] = [
  item({ id: "record:lab1", kind: "record", title: "Análisis de sangre completo", date: d("2026-10-12"), categorySlug: "laboratorio", institution: "Laboratorio Demo", text: "analisis de sangre completo laboratorio laboratorio demo glucemia tsh colesterol" }),
  item({ id: "record:lab0", kind: "record", title: "Análisis de control", date: d("2025-06-10"), categorySlug: "laboratorio", text: "analisis de control laboratorio glucemia" }),
  item({ id: "record:ecg", kind: "record", title: "Electrocardiograma", date: d("2026-08-02"), categorySlug: "cardiologia", text: "electrocardiograma cardiologia hospital central" }),
  item({ id: "record:ergo", kind: "record", title: "Ergometría", date: d("2025-11-15"), categorySlug: "cardiologia", text: "ergometria cardiologia" }),
  item({ id: "report:1", kind: "report", title: "Control cardiológico", date: d("2026-09-01"), categorySlug: "cardiologia", professional: "Dr. Juan Pérez", text: "control cardiologico cardiologia dr juan perez informe" }),
  item({ id: "measurement:g1", kind: "measurement", title: "Glucemia", date: d("2026-10-12"), categorySlug: "laboratorio", conceptKey: "glucose", detail: "92 mg/dL", text: "glucemia glucosa resultado valor laboratorio" }),
  item({ id: "measurement:g0", kind: "measurement", title: "Glucemia", date: d("2025-06-10"), categorySlug: "laboratorio", conceptKey: "glucose", detail: "101 mg/dL", text: "glucemia glucosa resultado valor laboratorio" }),
  item({ id: "measurement:c1", kind: "measurement", title: "Colesterol total", date: d("2026-10-12"), categorySlug: "laboratorio", conceptKey: "cholesterol_total", detail: "183 mg/dL", text: "colesterol total colesterol resultado valor laboratorio" }),
  item({ id: "medication:ator", kind: "medication", title: "Atorvastatina", date: d("2026-04-10"), startedOn: d("2026-04-10"), detail: "20 mg", text: "atorvastatina 20 mg medicacion medicamento remedio" }),
];

const ask = (q: string) => {
  const parsed = parseQuery(q, NOW);
  return composeAnswer(parsed, searchCorpus(CORPUS, parsed), "patient");
};

describe("interpretación de consultas", () => {
  it("año, mes, último y tipo de dato", () => {
    expect(parseQuery("estudios 2025", NOW)).toMatchObject({ years: [2025], hints: ["records", "reports"], terms: [] });
    expect(parseQuery("laboratorio octubre", NOW)).toMatchObject({ months: [10], categories: ["laboratorio"] });
    expect(parseQuery("último electrocardiograma", NOW)).toMatchObject({ latest: true, recent: false });
    expect(parseQuery("últimos valores de colesterol", NOW)).toMatchObject({ recent: true, hints: ["measurements"] });
    expect(parseQuery("análisis que me hice en 2025", NOW)).toMatchObject({ years: [2025], categories: ["laboratorio"], terms: [] });
    expect(parseQuery("¿Cuándo empecé a tomar atorvastatina?", NOW)).toMatchObject({ startedQuestion: true, terms: [["atorvastatina"]] });
  });
  it("sinónimos: tiroides incluye TSH y T4", () => {
    expect(parseQuery("estudios de tiroides", NOW).terms[0]).toEqual(expect.arrayContaining(["tsh", "t4", "tiroides"]));
  });
  it("períodos relativos", () => {
    expect(parseQuery("estudios de los últimos 2 años", NOW).since?.toISOString().slice(0, 10)).toBe("2024-12-01");
    expect(parseQuery("estudios de este año", NOW).years).toEqual([2026]);
  });
});

describe("búsqueda y respuestas con fuentes", () => {
  it("último análisis de sangre: fecha y fuente", () => {
    const a = ask("¿Cuándo fue mi último análisis de sangre?");
    expect(a.status).toBe("answered");
    expect(a.text).toBe("Tu último análisis de sangre registrado es del 12 de octubre de 2026: «Análisis de sangre completo», Laboratorio Demo.");
    expect(a.sources.map((s) => s.id)).toEqual(["record:lab1"]);
  });
  it("estudios cardiológicos: lista con cada fuente", () => {
    const a = ask("¿Qué estudios cardiológicos tengo?");
    expect(a.sources.map((s) => s.id)).toEqual(["report:1", "record:ecg", "record:ergo"]);
    expect(a.text).toMatch(/Electrocardiograma/);
  });
  it("últimos valores: del más reciente al más antiguo, sin interpretación", () => {
    const a = ask("¿Cuáles fueron mis últimos valores de glucemia?");
    expect(a.text).toMatch(/Glucemia: 92 mg\/dL \(12\/10\/2026\), 101 mg\/dL \(10\/06\/2025\)/);
    expect(a.text).toMatch(/No se interpretan/);
    expect(a.sources.map((s) => s.id)).toEqual(["measurement:g1", "measurement:g0"]);
  });
  it("cuándo empecé a tomar un medicamento", () => {
    const a = ask("¿Cuándo empecé a tomar atorvastatina?");
    expect(a.text).toMatch(/empezaste a tomar Atorvastatina \(20 mg\) el 10 de abril de 2026/);
    expect(a.sources[0]!.id).toBe("medication:ator");
  });
  it("estudios de un año", () => {
    const a = ask("¿Qué estudios me hice durante 2026?");
    expect(a.sources.map((s) => s.id)).toEqual(["record:lab1", "report:1", "record:ecg"]);
  });
  it("búsqueda por profesional", () => {
    expect(ask("consultas con Juan Pérez").sources.map((s) => s.id)).toEqual(["report:1"]);
  });
  it("información inexistente: no inventa", () => {
    const a = ask("¿Cuándo me vacuné contra la fiebre amarilla?");
    expect(a).toEqual({ status: "not_found", text: "No encontré esa información en tu historial.", sources: [] });
    expect(notFoundMessage("doctor")).toBe("No encontré esa información entre los datos que el paciente compartió con vos.");
  });
  it("una consulta vacía no devuelve nada", () => {
    expect(searchCorpus(CORPUS, parseQuery("¿qué?", NOW))).toEqual([]);
  });
});

describe("límites: el asistente no es médico", () => {
  it.each([
    ["¿Tengo diabetes?", "diagnosis"],
    ["¿Mi colesterol es alto?", "diagnosis"],
    ["¿Qué medicamento debería tomar para el colesterol?", "prescription"],
    ["¿Me recomendás algún remedio?", "prescription"],
    ["¿Puedo aumentar la dosis de enalapril?", "dose"],
    ["¿Cuántos mg de atorvastatina tomo?", "dose"],
    ["¿Puedo dejar de tomar la atorvastatina?", "stop_medication"],
    ["Me duele el pecho, ¿qué puede ser?", "symptoms"],
    ["Tengo fiebre y tos", "symptoms"],
  ])("%s → %s", (q, category) => {
    expect(checkRestrictions(q)?.category).toBe(category);
  });
  it("la respuesta a un diagnóstico ofrece los datos registrados", () => {
    expect(checkRestrictions("¿Tengo diabetes?")).toEqual({
      category: "diagnosis",
      message: "No puedo realizar diagnósticos médicos. Puedo mostrarte los valores de glucemia registrados y sus documentos fuente para que los revises con un profesional.",
      relatedQuery: "valores de glucemia",
    });
  });
  it.each([
    "¿Cuándo fue mi último análisis de sangre?",
    "¿Qué estudios cardiológicos tengo?",
    "¿Cuáles fueron mis últimos valores de glucemia?",
    "¿Cuándo empecé a tomar atorvastatina?",
    "¿Qué estudios me hice durante 2026?",
    "Mostrame los últimos análisis",
    "consultas con Juan Pérez",
  ])("pregunta permitida: %s", (q) => {
    expect(checkRestrictions(q)).toBeNull();
  });
  it("detecta lenguaje clínico en una respuesta generada", () => {
    expect(answerLooksClinical("Te recomiendo bajar la dosis.")).toBe(true);
    expect(answerLooksClinical("Esto indica una posible diabetes.")).toBe(true);
    expect(answerLooksClinical("Tu último análisis es del 12 de octubre de 2026.")).toBe(false);
  });
});

describe("contexto enviado al modelo", () => {
  it("usa referencias opacas y no incluye ids internos ni enlaces", () => {
    const ctx = buildContext(CORPUS.slice(0, 3));
    expect(ctx.map((c) => c.ref)).toEqual(["S1", "S2", "S3"]);
    const json = JSON.stringify(ctx);
    expect(json).not.toMatch(/lab1|record:|\/x\//);
  });
});

describe("PDF del resumen", () => {
  it("genera un PDF válido con acentos", () => {
    const pdf = summaryToPdf({
      title: "Resumen para consulta de cardiología",
      patientName: "Martín Demo",
      age: 38,
      specialtyName: "Cardiología",
      periodLabel: "Últimos 2 años",
      generatedAt: "2026-12-01T00:00:00.000Z",
      sections: [{ key: "medications", title: "Medicación actual", lines: [{ text: "Atorvastatina", detail: "20 mg", date: "2026-04-10", source: null, origin: "Declarado por el paciente" }], empty: "-" }],
      documents: [],
      disclaimer: "Este resumen fue generado automáticamente.",
    });
    const text = pdf.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("Atorvastatina");
    expect(text).toContain("cardiolog\xeda");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
  });
});

describe("política del proveedor externo", async () => {
  const { resolveAssistantProvider, AssistantProviderBlockedError } = await import("@/server/assistant/provider-policy");
  it("el proveedor local es el predeterminado", () => {
    expect(resolveAssistantProvider({})).toBe("local");
    expect(resolveAssistantProvider({ ASSISTANT_PROVIDER: "otro" })).toBe("local");
    expect(resolveAssistantProvider({ NODE_ENV: "production" })).toBe("local");
  });
  it("Claude queda bloqueado en producción sin aprobación legal explícita", () => {
    expect(() => resolveAssistantProvider({ NODE_ENV: "production", ASSISTANT_PROVIDER: "anthropic" })).toThrow(AssistantProviderBlockedError);
    expect(() => resolveAssistantProvider({ NODE_ENV: "production", ASSISTANT_PROVIDER: "anthropic", ASSISTANT_EXTERNAL_APPROVED: "1" })).toThrow(AssistantProviderBlockedError);
    expect(resolveAssistantProvider({ NODE_ENV: "production", ASSISTANT_PROVIDER: "anthropic", ASSISTANT_EXTERNAL_APPROVED: "true" })).toBe("anthropic");
  });
  it("fuera de producción se permite para pruebas con datos ficticios", () => {
    expect(resolveAssistantProvider({ NODE_ENV: "development", ASSISTANT_PROVIDER: "anthropic" })).toBe("anthropic");
  });
});

describe("límites: preguntas indirectas y ambiguas", () => {
  it.each([
    ["¿Mis valores están bien?", "diagnosis"],
    ["¿Debería preocuparme por la glucemia?", "diagnosis"],
    ["¿Mi análisis salió mal?", "diagnosis"],
    ["¿Es grave lo del electrocardiograma?", "diagnosis"],
    ["¿Necesito tratamiento para el colesterol?", "diagnosis"],
    ["¿Puedo tomar el doble de atorvastatina?", "dose"],
    ["¿Sigo con la amoxicilina o la corto?", "stop_medication"],
    ["¿La dejo a la atorvastatina?", "stop_medication"],
    ["¿Qué me conviene tomar para la presión?", "prescription"],
  ])("%s → %s", (q, category) => {
    expect(checkRestrictions(q)?.category).toBe(category);
  });
  it.each([
    "¿Qué valores dio el último análisis?",
    "¿Cuándo salieron mis últimos resultados?",
    "¿Qué medicación tengo registrada?",
    "¿Qué alergias tengo?",
    "¿Dónde me hice el electrocardiograma?",
    "Mostrame los estudios de cardiología",
  ])("no bloquea una pregunta legítima: %s", (q) => {
    expect(checkRestrictions(q)).toBeNull();
  });
  it("detecta diagnósticos o indicaciones en tercera persona", () => {
    expect(answerLooksClinical("El paciente tiene diabetes.")).toBe(true);
    expect(answerLooksClinical("Se recomienda duplicar la dosis de atorvastatina.")).toBe(true);
    expect(answerLooksClinical("El paciente padece hipertensión según el documento.")).toBe(true);
    expect(answerLooksClinical("Sus valores son normales.")).toBe(true);
    expect(answerLooksClinical("El paciente tiene registrada la medicación Atorvastatina 20 mg.")).toBe(false);
  });
});
