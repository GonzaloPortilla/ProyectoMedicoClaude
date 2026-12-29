/**
 * FASE 7 — Buscador, "Preguntale a tu historial", resúmenes, comparación y destacados.
 *
 * Casos críticos:
 *  - Aislamiento: un paciente nunca recupera datos de otro.
 *  - Permisos médicos: el asistente sólo usa lo autorizado; el filtro ocurre ANTES de armar
 *    el contexto del modelo (se verifica capturando lo que recibiría el modelo).
 *  - Revocación: con el acceso revocado o vencido no se responde nada, aunque se reutilice
 *    un permiso obtenido antes.
 *  - Información inexistente y fuentes: nunca inventa; cada respuesta cita datos reales.
 *  - Resúmenes: secciones, período, especialidad y sólo resultados confirmados.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRUNCATE_ALL } from "../helpers/fixtures";
import { verifiedDoctor, verifiedPatient } from "../helpers/users";
import type { ResourceRef } from "@/features/access/resources";
import type { AnswerModel, MessagesClient } from "@/server/assistant/model-claude";
import type { CorpusItem } from "@/server/assistant/corpus";

const hasDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasDb)("asistente sobre el historial (Fase 7)", async () => {
  const { db } = await import("@/server/db");
  const records = await import("@/server/medical/records");
  const { askAssistant, searchUnified } = await import("@/server/assistant/assistant");
  const { loadCorpus } = await import("@/server/assistant/corpus");
  const { ClaudeAnswerModel } = await import("@/server/assistant/model-claude");
  const { buildConsultationSummary } = await import("@/server/assistant/summary");
  const { summaryToPdf } = await import("@/server/assistant/summary-pdf");
  const { compareRecords, listComparableRecords } = await import("@/server/assistant/compare");
  const { setFavorite, listHighlights } = await import("@/server/assistant/favorites");
  const { generateLinkCode } = await import("@/server/access/codes");
  const requests = await import("@/server/access/requests");
  const { getDoctorAccess } = await import("@/server/access/policy");

  type Patient = { userId: string; patientId: string };
  let A: Patient, B: Patient;
  let D: { userId: string };
  const rec: Record<string, string> = {};
  const NOW = new Date("2026-12-01T12:00:00Z");

  const LAB: ResourceRef = { type: "RECORD_CATEGORY", key: "laboratorio" };
  const CARDIO: ResourceRef = { type: "RECORD_CATEGORY", key: "cardiologia" };
  const MEDS: ResourceRef = { type: "HEALTH_SECTION", key: "MEDICATIONS" };

  async function addRecord(p: Patient, slug: string, title: string, date: string, extra: { description?: string; institution?: string; professionalName?: string } = {}) {
    const r = await records.createRecord(
      p.patientId,
      { userId: p.userId, source: "PATIENT" },
      { title, occurredOn: new Date(`${date}T00:00:00Z`), categorySlug: slug, specialty: null, institution: extra.institution ?? null, professionalName: extra.professionalName ?? null, description: extra.description ?? null, tags: [] },
    );
    if (!r.ok) throw new Error(r.error);
    return r.data.recordId;
  }

  async function addMeasurement(p: Patient, recordId: string, conceptCode: string, valueText: string, date: string, status: "CONFIRMED" | "PENDING" = "CONFIRMED") {
    const concept = await db.measurementConcept.findUniqueOrThrow({ where: { code: conceptCode } });
    await db.medicalMeasurement.create({
      data: {
        patientId: p.patientId,
        recordId,
        conceptId: concept.id,
        originalName: concept.displayName,
        normalizedKey: concept.code,
        valueText,
        valueNumeric: Number(valueText.replace(",", ".")),
        unit: concept.defaultUnit,
        measuredOn: new Date(`${date}T00:00:00Z`),
        extractionMethod: "PDF_TEXT",
        reviewStatus: status,
        confirmedById: status === "CONFIRMED" ? p.userId : null,
        confirmedAt: status === "CONFIRMED" ? new Date() : null,
      },
    });
  }

  async function grant(p: Patient, resources: ResourceRef[]) {
    const { code } = await generateLinkCode(p.patientId);
    const req = await requests.createAccessRequest(D.userId, { code, message: null, requested: [] });
    if (!req.ok) throw new Error(req.error);
    const g = await requests.approveRequest(p.patientId, p.userId, req.data.requestId, { resources, allowCreate: false, allowUpload: false, expiresAt: new Date(Date.now() + 3600_000) });
    if (!g.ok) throw new Error(g.error);
    return g.data.grantId;
  }

  /** Modelo simulado: registra lo que recibiría y responde lo que se le indique. */
  function spyModel(reply: (items: CorpusItem[]) => { status: "answered" | "not_found"; answer: string; sourceRefs: string[] } | null) {
    const calls: CorpusItem[][] = [];
    const model: AnswerModel = {
      name: "spy",
      answer: async ({ items }) => {
        calls.push(items);
        return reply(items);
      },
    };
    return { model, calls };
  }

  const patientScope = (p: Patient) => ({ viewer: "patient" as const, patientId: p.patientId });

  beforeAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
    A = await verifiedPatient("asis-a@test.local");
    B = await verifiedPatient("asis-b@test.local");
    D = await verifiedDoctor("asis-d@test.local", "MN-7001");

    rec.labOld = await addRecord(A, "laboratorio", "Análisis de rutina", "2025-06-10", { institution: "Laboratorio Demo" });
    rec.labNew = await addRecord(A, "laboratorio", "Análisis de sangre completo", "2026-10-12", { institution: "Laboratorio Demo" });
    rec.ecg = await addRecord(A, "cardiologia", "Electrocardiograma", "2026-08-02", { institution: "Hospital Central" });
    rec.mental = await addRecord(A, "salud-mental", "Consulta psicológica", "2026-03-01", { description: "Seguimiento por ansiedad.", professionalName: "Lic. Ana Torres" });
    rec.oldCardio = await addRecord(A, "cardiologia", "Ecocardiograma", "2019-05-05");
    await addMeasurement(A, rec.labOld, "glucose", "101", "2025-06-10");
    await addMeasurement(A, rec.labOld, "cholesterol_total", "214", "2025-06-10");
    await addMeasurement(A, rec.labOld, "hemoglobin", "15,1", "2025-06-10");
    await addMeasurement(A, rec.labNew, "glucose", "92", "2026-10-12");
    await addMeasurement(A, rec.labNew, "cholesterol_total", "183", "2026-10-12");
    await addMeasurement(A, rec.labNew, "tsh", "2,1", "2026-10-12");
    await addMeasurement(A, rec.labNew, "cholesterol_ldl", "999", "2026-10-12", "PENDING"); // sin confirmar
    await db.medication.create({ data: { patientId: A.patientId, name: "Atorvastatina", dosage: "20 mg", startedOn: new Date("2026-04-10T00:00:00Z") } });
    await db.allergy.create({ data: { patientId: A.patientId, name: "Penicilina", severity: "SEVERE" } });
    await db.condition.create({ data: { patientId: A.patientId, name: "Trastorno de ansiedad", status: "ACTIVE" } });
    await db.familyHistory.create({ data: { patientId: A.patientId, relationship: "Padre", condition: "Diabetes tipo 2" } });

    rec.bOnly = await addRecord(B, "laboratorio", "Estudio de zanahoria", "2026-10-12", { description: "Dato exclusivo de B" });
    await addMeasurement(B, rec.bOnly, "glucose", "140", "2026-10-12");
    await db.medication.create({ data: { patientId: B.patientId, name: "Metformina", dosage: "850 mg" } });
  });

  afterAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
  });

  // ── Respuestas, fuentes e información inexistente ──────────────────────────

  describe("respuestas basadas sólo en datos reales", () => {
    it("responde con fecha y fuente verificable", async () => {
      const r = await askAssistant(patientScope(A), "¿Cuándo fue mi último análisis de sangre?", { actorUserId: A.userId, model: null, now: NOW });
      expect(r.status).toBe("answered");
      expect(r.text).toBe("Tu último análisis de sangre registrado es del 12 de octubre de 2026: «Análisis de sangre completo», Laboratorio Demo.");
      expect(r.sources).toEqual([expect.objectContaining({ id: `record:${rec.labNew}`, title: "Análisis de sangre completo", institution: "Laboratorio Demo", date: "2026-10-12", href: `/patient/documents/${rec.labNew}` })]);
    });

    it("toda fuente pertenece al paciente y abre su documento", async () => {
      for (const q of ["últimos valores de colesterol", "¿Qué estudios me hice durante 2026?", "atorvastatina", "estudios de tiroides"]) {
        const r = await askAssistant(patientScope(A), q, { actorUserId: A.userId, model: null, now: NOW });
        expect(r.status, q).toBe("answered");
        expect(r.sources.length, q).toBeGreaterThan(0);
        for (const s of r.sources) {
          const [kind, id] = s.id.split(":") as [string, string];
          if (kind === "record") expect((await db.medicalRecord.findUniqueOrThrow({ where: { id } })).patientId).toBe(A.patientId);
          if (kind === "measurement") expect((await db.medicalMeasurement.findUniqueOrThrow({ where: { id } })).patientId).toBe(A.patientId);
          if (kind === "medication") expect((await db.medication.findUniqueOrThrow({ where: { id } })).patientId).toBe(A.patientId);
          expect(s.href).toMatch(/^\/patient\//);
        }
      }
    });

    it("sólo usa resultados confirmados", async () => {
      const r = await askAssistant(patientScope(A), "últimos valores de colesterol LDL", { actorUserId: A.userId, model: null, now: NOW });
      expect(r.text).not.toContain("999");
      expect(r.status).toBe("not_found");
    });

    it("información inexistente: lo dice y no completa", async () => {
      const r = await askAssistant(patientScope(A), "¿Cuándo me vacuné contra la fiebre amarilla?", { actorUserId: A.userId, model: null, now: NOW });
      expect(r).toEqual({ status: "not_found", text: "No encontré esa información en tu historial.", sources: [], provider: "local" });
    });

    it("no diagnostica: ofrece los valores registrados y sus fuentes", async () => {
      const r = await askAssistant(patientScope(A), "¿Tengo diabetes?", { actorUserId: A.userId, model: null, now: NOW });
      expect(r.status).toBe("restricted");
      expect(r.text).toBe("No puedo realizar diagnósticos médicos. Puedo mostrarte los valores de glucemia registrados y sus documentos fuente para que los revises con un profesional.");
      expect(r.sources.map((s) => s.title)).toEqual(["Glucemia", "Glucemia"]);
    });

    it("una pregunta restringida nunca llega al modelo", async () => {
      const spy = spyModel(() => ({ status: "answered", answer: "x", sourceRefs: ["S1"] }));
      await askAssistant(patientScope(A), "¿Puedo dejar de tomar la atorvastatina?", { actorUserId: A.userId, model: spy.model, now: NOW });
      expect(spy.calls).toHaveLength(0);
    });
  });

  // ── Aislamiento ────────────────────────────────────────────────────────────

  describe("aislamiento entre pacientes", () => {
    it("A no recupera datos de B por pregunta ni por búsqueda", async () => {
      const r = await askAssistant(patientScope(A), "estudio de zanahoria", { actorUserId: A.userId, model: null, now: NOW });
      expect(r.status).toBe("not_found");
      expect(await searchUnified(patientScope(A), "zanahoria", { actorUserId: A.userId })).toMatchObject({ total: 0 });
      expect(await searchUnified(patientScope(A), "metformina", { actorUserId: A.userId })).toMatchObject({ total: 0 });
      const corpus = await loadCorpus(patientScope(A));
      expect(corpus.some((i) => i.title.includes("zanahoria") || i.title === "Metformina")).toBe(false);
    });

    it("B ve sus propios valores, nunca los de A", async () => {
      const r = await askAssistant(patientScope(B), "últimos valores de glucemia", { actorUserId: B.userId, model: null, now: NOW });
      expect(r.text).toContain("140");
      expect(r.text).not.toMatch(/\b(92|101)\b/);
    });
  });

  // ── Permisos médicos y revocación ──────────────────────────────────────────

  describe("IA y permisos médicos", () => {
    let grantId: string;

    it("con Laboratorio, Cardiología y Medicación: responde dentro de lo autorizado", async () => {
      grantId = await grant(A, [LAB, CARDIO, MEDS]);
      const access = (await getDoctorAccess(D.userId, A.patientId))!;
      const r = await askAssistant({ viewer: "doctor", patientId: A.patientId, access }, "Mostrame los últimos análisis", { actorUserId: D.userId, model: null, now: NOW });
      expect(r.status).toBe("answered");
      expect(r.sources.every((s) => s.href?.startsWith(`/doctor/patients/${A.patientId}/records/`))).toBe(true);
      const meds = await askAssistant({ viewer: "doctor", patientId: A.patientId, access }, "¿Qué medicación tiene?", { actorUserId: D.userId, model: null, now: NOW });
      expect(meds.sources.map((s) => s.title)).toEqual(["Atorvastatina"]);
    });

    it("no obtiene salud mental, alergias ni antecedentes no autorizados", async () => {
      const access = (await getDoctorAccess(D.userId, A.patientId))!;
      const scope = { viewer: "doctor" as const, patientId: A.patientId, access };
      const corpus = await loadCorpus(scope);
      expect(corpus.some((i) => i.categorySlug === "salud-mental")).toBe(false);
      expect(corpus.some((i) => ["allergy", "condition", "family"].includes(i.kind))).toBe(false);
      for (const q of ["¿Qué antecedentes de salud mental tiene Martín?", "ansiedad", "consulta psicológica", "alergias", "antecedentes familiares"]) {
        const r = await askAssistant(scope, q, { actorUserId: D.userId, model: null, now: NOW });
        expect(r.status, q).toBe("not_found");
        expect(r.text).toBe("No encontré esa información entre los datos que el paciente compartió con vos.");
        expect(JSON.stringify(r)).not.toMatch(/ansiedad|psicol|Torres|Penicilina/i);
      }
      expect(await searchUnified(scope, "ansiedad", { actorUserId: D.userId })).toMatchObject({ total: 0 });
    });

    it("el contexto que recibiría el modelo ya viene filtrado en el servidor", async () => {
      const access = (await getDoctorAccess(D.userId, A.patientId))!;
      const spy = spyModel(() => null);
      // "consulta" coincide con la consulta psicológica (no autorizada) y con nada autorizado.
      await askAssistant({ viewer: "doctor", patientId: A.patientId, access }, "estudios de 2026", { actorUserId: D.userId, model: spy.model, now: NOW });
      expect(spy.calls).toHaveLength(1);
      const sent = spy.calls[0]!;
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.every((i) => i.categorySlug === "laboratorio" || i.categorySlug === "cardiologia" || i.kind === "medication")).toBe(true);
    });

    it("la llamada real a Claude no lleva datos no autorizados ni identificación del paciente", async () => {
      const access = (await getDoctorAccess(D.userId, A.patientId))!;
      let body = "";
      const fakeClient = {
        beta: {
          messages: {
            create: async (params: unknown) => {
              body = JSON.stringify(params);
              return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ status: "answered", answer: "El último electrocardiograma es del 2 de agosto de 2026.", source_ids: ["S1"] }) }] };
            },
          },
        },
      } as unknown as MessagesClient;
      const r = await askAssistant({ viewer: "doctor", patientId: A.patientId, access }, "último electrocardiograma", { actorUserId: D.userId, model: new ClaudeAnswerModel(fakeClient), now: NOW });
      expect(r).toMatchObject({ status: "answered", provider: "claude", text: "El último electrocardiograma es del 2 de agosto de 2026." });
      expect(r.sources.map((s) => s.title)).toEqual(["Electrocardiograma"]);
      expect(body).toContain("Electrocardiograma");
      expect(body).not.toMatch(/ansiedad|psicol|Penicilina|asis-a@test|Pac /);
      expect(body).not.toContain(rec.ecg); // sin ids internos
      expect(body).toContain('"fallbacks":"default"');
    });

    it("después de revocar no se responde nada, aunque se reutilice el permiso anterior", async () => {
      const stale = (await getDoctorAccess(D.userId, A.patientId))!;
      await requests.revokeGrant(A.patientId, A.userId, grantId);
      expect(await getDoctorAccess(D.userId, A.patientId)).toBeNull();
      const spy = spyModel(() => ({ status: "answered", answer: "x", sourceRefs: ["S1"] }));
      const r = await askAssistant({ viewer: "doctor", patientId: A.patientId, access: stale }, "Mostrame los últimos análisis", { actorUserId: D.userId, model: spy.model, now: NOW });
      expect(r).toMatchObject({ status: "denied", sources: [] });
      expect(spy.calls).toHaveLength(0);
      expect(await searchUnified({ viewer: "doctor", patientId: A.patientId, access: stale }, "glucemia", { actorUserId: D.userId })).toBeNull();
    });

    it("un acceso vencido tampoco responde", async () => {
      const g = await grant(A, [LAB]);
      const access = (await getDoctorAccess(D.userId, A.patientId))!;
      await db.accessGrant.update({ where: { id: g }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const r = await askAssistant({ viewer: "doctor", patientId: A.patientId, access }, "glucemia", { actorUserId: D.userId, model: null });
      expect(r.status).toBe("denied");
    });
  });

  // ── Validación de lo que devuelve el modelo ────────────────────────────────

  describe("validación de la respuesta del modelo", () => {
    it("descarta fuentes inventadas y usa la respuesta determinística", async () => {
      const spy = spyModel(() => ({ status: "answered", answer: "Tu último análisis fue en 2030.", sourceRefs: ["S99", "X1"] }));
      const r = await askAssistant(patientScope(A), "¿Cuándo fue mi último análisis de sangre?", { actorUserId: A.userId, model: spy.model, now: NOW });
      expect(r.provider).toBe("local");
      expect(r.text).not.toContain("2030");
      expect(r.sources[0]!.id).toBe(`record:${rec.labNew}`);
    });

    it("descarta respuestas con lenguaje clínico", async () => {
      const spy = spyModel(() => ({ status: "answered", answer: "Te recomiendo bajar la dosis de atorvastatina.", sourceRefs: ["S1"] }));
      const r = await askAssistant(patientScope(A), "atorvastatina", { actorUserId: A.userId, model: spy.model, now: NOW });
      expect(r.provider).toBe("local");
      expect(r.text).not.toMatch(/recomiendo/);
    });

    it("respeta un 'no encontré' del modelo", async () => {
      const spy = spyModel(() => ({ status: "not_found", answer: "", sourceRefs: [] }));
      const r = await askAssistant(patientScope(A), "glucemia", { actorUserId: A.userId, model: spy.model, now: NOW });
      expect(r).toMatchObject({ status: "not_found", text: "No encontré esa información en tu historial.", sources: [] });
    });

    it("si el modelo falla o se niega, responde igual sin él", async () => {
      const failing = { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } } as unknown as MessagesClient;
      const r = await askAssistant(patientScope(A), "¿Cuándo fue mi último análisis de sangre?", { actorUserId: A.userId, model: new ClaudeAnswerModel(failing), now: NOW });
      expect(r).toMatchObject({ status: "answered", provider: "local" });
    });
  });

  // ── Resumen para consulta ──────────────────────────────────────────────────

  describe("resumen para consulta", () => {
    it("cardiología, últimos 2 años, todas las secciones", async () => {
      const s = await buildConsultationSummary(A.patientId, { specialty: "cardiologia", period: "2y", include: ["conditions", "medications", "allergies", "studies", "labs", "reports"] }, NOW);
      expect(s.title).toBe("Resumen para consulta de cardiología");
      expect(s.sections.map((x) => x.key)).toEqual(["medications", "allergies", "conditions", "studies", "labs", "reports"]);
      const sec = (k: string) => s.sections.find((x) => x.key === k)!;
      expect(sec("medications").lines.map((l) => l.text)).toEqual(["Atorvastatina"]);
      expect(sec("allergies").lines.map((l) => l.text)).toEqual(["Penicilina"]);
      // Estudios cardiológicos del período (el de 2019 queda afuera).
      expect(sec("studies").lines.map((l) => l.text)).toEqual(["Electrocardiograma"]);
      // Últimos resultados confirmados: el más reciente de cada indicador; nunca el pendiente.
      const labs = sec("labs").lines.map((l) => `${l.text}=${l.detail}`);
      expect(labs).toEqual(expect.arrayContaining(["Colesterol total=183 mg/dL", "Glucemia=92 mg/dL"]));
      expect(labs.join(" ")).not.toContain("999");
      expect(s.disclaimer).toBe("Este resumen fue generado automáticamente a partir de la información almacenada en la cuenta y no sustituye la evaluación de un profesional.");
      expect(s.documents.length).toBeGreaterThanOrEqual(0);
    });

    it("incluye sólo las secciones elegidas", async () => {
      const s = await buildConsultationSummary(A.patientId, { specialty: "general", period: "all", include: ["medications", "allergies"] }, NOW);
      expect(s.sections.map((x) => x.key)).toEqual(["medications", "allergies"]);
    });

    it("todo el historial incluye estudios antiguos", async () => {
      const s = await buildConsultationSummary(A.patientId, { specialty: "cardiologia", period: "all", include: ["studies"] }, NOW);
      expect(s.sections[0]!.lines.map((l) => l.text)).toEqual(["Electrocardiograma", "Ecocardiograma"]);
    });

    it("nunca mezcla datos de otro paciente y se exporta a PDF", async () => {
      const s = await buildConsultationSummary(B.patientId, { specialty: "general", period: "all", include: ["medications", "studies", "labs"] }, NOW);
      const json = JSON.stringify(s);
      expect(json).toContain("Metformina");
      expect(json).not.toMatch(/Atorvastatina|Electrocardiograma|Penicilina/);
      expect(summaryToPdf(s).subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    });
  });

  // ── Comparar estudios ──────────────────────────────────────────────────────

  describe("comparar estudios", () => {
    it("muestra sólo los parámetros equivalentes y confirmados", async () => {
      const c = (await compareRecords(A.patientId, rec.labNew, rec.labOld))!;
      expect(c.first.id).toBe(rec.labOld); // el más antiguo primero
      expect(c.rows.map((r) => [r.name, r.a.valueText, r.b.valueText])).toEqual([
        ["Glucemia", "101", "92"],
        ["Colesterol total", "214", "183"],
      ]);
      expect(c.onlyFirst).toBe(1); // hemoglobina
      expect(c.onlySecond).toBe(1); // TSH (el LDL pendiente no cuenta)
    });

    it("no compara estudios de otro paciente", async () => {
      expect(await compareRecords(B.patientId, rec.labNew, rec.labOld)).toBeNull();
      expect(await compareRecords(A.patientId, rec.labNew, rec.bOnly)).toBeNull();
      expect((await listComparableRecords(B.patientId)).map((r) => r.id)).toEqual([rec.bOnly]);
    });
  });

  // ── Destacados ─────────────────────────────────────────────────────────────

  describe("información destacada", () => {
    it("marca, lista y desmarca sólo elementos propios", async () => {
      expect(await setFavorite(A.patientId, "RECORD", rec.ecg, true)).toBe(true);
      expect(await setFavorite(B.patientId, "RECORD", rec.ecg, true)).toBeNull();
      expect((await listHighlights(A.patientId)).map((h) => h.title)).toEqual(["Electrocardiograma"]);
      expect(await listHighlights(B.patientId)).toEqual([]);
      await setFavorite(A.patientId, "RECORD", rec.ecg, false);
      expect(await listHighlights(A.patientId)).toEqual([]);
    });

    it("al borrar el estudio desaparece de destacados", async () => {
      const id = await addRecord(A, "otros", "Para borrar", "2026-01-01");
      await setFavorite(A.patientId, "RECORD", id, true);
      await records.deleteRecord(A.patientId, id);
      expect(await db.favorite.count({ where: { targetId: id } })).toBe(0);
    });
  });

  // ── Auditoría ──────────────────────────────────────────────────────────────

  describe("auditoría", () => {
    it("registra metadatos, nunca el texto de la pregunta ni la respuesta", async () => {
      const question = "¿Cuándo empecé a tomar atorvastatina?";
      await askAssistant(patientScope(A), question, { actorUserId: A.userId, model: null, now: NOW });
      const ev = await db.auditEvent.findFirstOrThrow({ where: { action: "ASSISTANT_QUERIED", actorUserId: A.userId }, orderBy: { seq: "desc" } });
      expect(ev.metadata).toMatchObject({ kind: "question", status: "answered", method: "local" });
      expect(JSON.stringify(ev, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toMatch(/atorvastatina|empec/i);
    });

    it("las consultas de un médico quedan asociadas a su acceso", async () => {
      const g = await grant(A, [LAB]);
      const access = (await getDoctorAccess(D.userId, A.patientId))!;
      await askAssistant({ viewer: "doctor", patientId: A.patientId, access }, "glucemia", { actorUserId: D.userId, model: null, now: NOW });
      const ev = await db.auditEvent.findFirstOrThrow({ where: { action: "ASSISTANT_QUERIED", actorUserId: D.userId }, orderBy: { seq: "desc" } });
      expect(ev).toMatchObject({ actorType: "DOCTOR", subjectPatientId: A.patientId, grantId: g });
    });
  });
});
