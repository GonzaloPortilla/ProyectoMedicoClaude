/**
 * FASE 9 — utilidad entre consultas.
 *
 * Cubre: medicación (estados, validación, procedencia), recordatorios (idempotencia, avisos
 * perdidos, apagado automático), cola de trabajos (SKIP LOCKED, reintentos, fallas aisladas),
 * importación masiva con errores parciales, métricas manuales separadas del laboratorio,
 * notificaciones (preferencias, deduplicación, email limitado, vencimientos, solicitudes),
 * agenda y aislamiento entre pacientes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRUNCATE_ALL } from "../helpers/fixtures";
import { verifiedDoctor, verifiedPatient } from "../helpers/users";
import { makePdf, type LabRow } from "../../prisma/demo-documents";
import type { MedicationInput } from "@/server/medical/medications";
import type { ReminderInput } from "@/server/reminders/service";

const hasDb = !!process.env.TEST_DATABASE_URL;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe.skipIf(!hasDb)("utilidad entre consultas (Fase 9)", async () => {
  const { db } = await import("@/server/db");
  const meds = await import("@/server/medical/medications");
  const reminders = await import("@/server/reminders/service");
  const queue = await import("@/server/jobs/queue");
  const worker = await import("@/server/jobs/worker");
  const { handlers } = await import("@/server/jobs/handlers");
  const imports = await import("@/server/imports/service");
  const metrics = await import("@/server/metrics/service");
  const notifications = await import("@/server/notifications/notify");
  const { runAccessExpiryAlerts } = await import("@/server/notifications/alerts");
  const links = await import("@/server/sharing/links");
  const { generateLinkCode } = await import("@/server/access/codes");
  const requests = await import("@/server/access/requests");
  const measurements = await import("@/server/documents/measurements");
  const { loadCorpus } = await import("@/server/assistant/corpus");
  const calendar = await import("@/server/calendar/service");

  type Patient = { userId: string; patientId: string };
  let A: Patient, B: Patient;
  let D: { userId: string };

  const med = (over: Partial<MedicationInput> = {}): MedicationInput => ({
    name: "Enalapril",
    activeIngredient: "Enalapril",
    doseAmount: "10",
    doseUnit: "mg",
    frequency: "Cada 12 horas",
    scheduleTimes: ["09:00", "21:00"],
    startedOn: day("2021-06-15"),
    endedOn: null,
    status: "ACTIVE",
    professionalName: null,
    institution: null,
    reason: "Hipertensión arterial",
    sourceRecordId: null,
    notes: null,
    ...over,
  });

  const rem = (over: Partial<ReminderInput> = {}): ReminderInput => ({
    type: "MEDICATION",
    title: "Enalapril",
    note: null,
    medicationId: null,
    eventId: null,
    frequency: "DAILY",
    timeOfDay: "09:00",
    daysOfWeek: [],
    dayOfMonth: null,
    startDate: day("2026-12-01"),
    endDate: null,
    ...over,
  });

  const labPdf = (rows: LabRow[], title = "Analisis de sangre") => makePdf(title, "Fecha de extraccion: 18/11/2026  -  Protocolo N 9-TEST", rows, "Valores ficticios.", "Laboratorio Demo");
  const file = (name: string, body: Buffer) => ({ name, size: body.length, bytes: new Uint8Array(body) });

  beforeAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
    A = await verifiedPatient("fase9-a@test.local");
    B = await verifiedPatient("fase9-b@test.local");
    D = await verifiedDoctor("fase9-doc@test.local", "MN-9009");
  });

  afterAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
  });

  describe("medicación avanzada", () => {
    it("crea con todos los campos, procedencia PACIENTE fijada por el servidor", async () => {
      const r = await meds.createMedication(A.patientId, A.userId, med({ institution: "Hospital Demo", professionalName: "Dra. Demo" }));
      expect(r.ok).toBe(true);
      const m = await db.medication.findUniqueOrThrow({ where: { id: (r as { id: string }).id }, include: { institution: true } });
      expect(m).toMatchObject({ source: "PATIENT", status: "ACTIVE", doseUnit: "mg", scheduleTimes: ["09:00", "21:00"], activeIngredient: "Enalapril", reason: "Hipertensión arterial", professionalName: "Dra. Demo" });
      expect(m.doseAmount?.toString()).toBe("10");
      expect(m.institution?.name).toBe("Hospital Demo");
      expect(await db.auditEvent.count({ where: { action: "HEALTH_ENTRY_CREATED", resourceId: m.id } })).toBe(1);
    });

    it("valida fechas y estado coherentes", async () => {
      expect(await meds.createMedication(A.patientId, A.userId, med({ endedOn: day("2020-01-01") }))).toMatchObject({ ok: false, field: "endedOn" });
      // "Actual" con fin en el pasado: se pide marcarla como finalizada/suspendida.
      expect(await meds.createMedication(A.patientId, A.userId, med({ startedOn: day("2024-01-01"), endedOn: day("2024-02-01") }))).toMatchObject({ ok: false });
      expect((await meds.createMedication(A.patientId, A.userId, med({ name: "Amoxicilina", startedOn: day("2024-01-01"), endedOn: day("2024-01-08"), status: "COMPLETED" }))).ok).toBe(true);
    });

    it("el documento fuente tiene que ser del mismo paciente (servicio y base de datos)", async () => {
      const recB = await db.medicalRecord.create({ data: { patientId: B.patientId, title: "Receta B", occurredOn: day("2026-01-01"), categoryId: (await db.medicalCategory.findFirstOrThrow()).id, createdById: B.userId } });
      expect(await meds.createMedication(A.patientId, A.userId, med({ sourceRecordId: recB.id }))).toMatchObject({ ok: false });
      // Aun saltando el servicio, el trigger de la base lo impide.
      await expect(db.medication.create({ data: { patientId: A.patientId, name: "X", sourceRecordId: recB.id } })).rejects.toThrow();
    });

    it("cambiar el estado registra la fecha y apaga sus recordatorios", async () => {
      const m = (await meds.createMedication(A.patientId, A.userId, med({ name: "Atorvastatina", scheduleTimes: ["22:00"] }))) as { ok: true; id: string };
      const r = (await reminders.createReminder(A.patientId, A.userId, rem({ medicationId: m.id, title: "Atorvastatina", timeOfDay: "22:00" }))) as { ok: true; id: string };
      expect((await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).enabled).toBe(true);
      expect((await meds.changeMedicationStatus(A.patientId, A.userId, m.id, "SUSPENDED", null)).ok).toBe(true);
      const after = await db.medication.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.status).toBe("SUSPENDED");
      expect(after.endedOn).not.toBeNull();
      expect(after.statusChangedAt).not.toBeNull();
      expect(await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ enabled: false, nextRunAt: null });
      // No se puede registrar un fin futuro.
      const m2 = (await meds.createMedication(A.patientId, A.userId, med({ name: "Otra" }))) as { ok: true; id: string };
      expect(await meds.changeMedicationStatus(A.patientId, A.userId, m2.id, "COMPLETED", day("2099-01-01"))).toMatchObject({ ok: false, field: "endedOn" });
    });

    it("lo indicado por un médico: el paciente no lo reescribe ni lo borra, sólo cambia el estado", async () => {
      const docMed = await db.medication.create({ data: { patientId: A.patientId, source: "DOCTOR", createdById: D.userId, name: "Bisoprolol", doseAmount: 2.5, doseUnit: "mg" } });
      expect((await meds.updateMedication(A.patientId, A.userId, docMed.id, med({ name: "Cambiado" }))).ok).toBe(false);
      expect((await meds.deleteMedication(A.patientId, A.userId, docMed.id)).ok).toBe(false);
      expect((await db.medication.findUniqueOrThrow({ where: { id: docMed.id } })).name).toBe("Bisoprolol");
      expect((await meds.changeMedicationStatus(A.patientId, A.userId, docMed.id, "COMPLETED", null)).ok).toBe(true);
      expect((await db.medication.findUniqueOrThrow({ where: { id: docMed.id } })).source).toBe("DOCTOR");
    });

    it("aislamiento: B no ve, edita, cambia ni borra la medicación de A", async () => {
      const m = (await meds.createMedication(A.patientId, A.userId, med({ name: "Privada" }))) as { ok: true; id: string };
      expect(await meds.getMedication(B.patientId, m.id)).toBeNull();
      expect((await meds.listMedications(B.patientId)).some((x) => x.id === m.id)).toBe(false);
      expect((await meds.updateMedication(B.patientId, B.userId, m.id, med({ name: "Hack" }))).ok).toBe(false);
      expect((await meds.changeMedicationStatus(B.patientId, B.userId, m.id, "SUSPENDED", null)).ok).toBe(false);
      expect((await meds.deleteMedication(B.patientId, B.userId, m.id)).ok).toBe(false);
      expect(await db.medication.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({ name: "Privada", status: "ACTIVE" });
    });
  });

  describe("recordatorios", () => {
    it("crea, calcula el próximo aviso y permite activar/desactivar", async () => {
      const now = new Date("2026-12-29T11:00:00Z");
      const r = (await reminders.createReminder(A.patientId, A.userId, rem({ type: "CHECKUP", title: "Control de presión" }), now)) as { ok: true; id: string };
      expect((await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).nextRunAt?.toISOString()).toBe("2026-12-29T12:00:00.000Z");
      expect(await reminders.setReminderEnabled(A.patientId, r.id, false, now)).toBe(true);
      expect(await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ enabled: false, nextRunAt: null });
      expect(await reminders.setReminderEnabled(A.patientId, r.id, true, now)).toBe(true);
      expect((await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).nextRunAt?.toISOString()).toBe("2026-12-29T12:00:00.000Z");
      await reminders.deleteReminder(A.patientId, r.id);
    });

    it("no vincula medicación de otro paciente ni medicación que no es actual", async () => {
      const mB = (await meds.createMedication(B.patientId, B.userId, med({ name: "De B" }))) as { ok: true; id: string };
      expect((await reminders.createReminder(A.patientId, A.userId, rem({ medicationId: mB.id }))).ok).toBe(false);
      const old = (await meds.createMedication(A.patientId, A.userId, med({ name: "Vieja", status: "HISTORICAL", startedOn: null }))) as { ok: true; id: string };
      expect((await reminders.createReminder(A.patientId, A.userId, rem({ medicationId: old.id }))).ok).toBe(false);
    });

    it("avisa una sola vez por horario con el texto fijo, aunque corra dos veces", async () => {
      await db.notification.deleteMany({});
      await db.reminder.deleteMany({});
      const m = (await meds.createMedication(A.patientId, A.userId, med({ name: "Losartán", doseAmount: "50" }))) as { ok: true; id: string };
      const created = new Date("2026-12-29T11:00:00Z");
      const r = (await reminders.createReminder(A.patientId, A.userId, rem({ medicationId: m.id, title: "Losartán" }), created)) as { ok: true; id: string };
      const at = new Date("2026-12-29T12:00:30Z");
      expect(await reminders.runDueReminders(at)).toBe(1);
      // Otro worker procesando el mismo aviso (simulado): no duplica.
      await db.reminder.update({ where: { id: r.id }, data: { nextRunAt: new Date("2026-12-29T12:00:00Z") } });
      expect(await reminders.runDueReminders(at)).toBe(0);
      const list = await db.notification.findMany({ where: { userId: A.userId, type: "REMINDER" } });
      expect(list.map((n) => n.title)).toEqual(["Losartán 50 mg — 09:00"]);
      expect((await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).nextRunAt?.toISOString()).toBe("2026-12-30T12:00:00.000Z");
    });

    it("un aviso perdido hace horas no se manda tarde: se pasa al próximo", async () => {
      await db.notification.deleteMany({});
      const r = await db.reminder.findFirstOrThrow({ where: { patientId: A.patientId } });
      await db.reminder.update({ where: { id: r.id }, data: { nextRunAt: new Date("2026-12-30T12:00:00Z") } });
      expect(await reminders.runDueReminders(new Date("2026-12-30T20:00:00Z"))).toBe(0);
      expect(await db.notification.count({ where: { userId: A.userId } })).toBe(0);
      expect((await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).nextRunAt?.toISOString()).toBe("2026-12-31T12:00:00.000Z");
    });

    it("si la medicación dejó de ser actual, el recordatorio se apaga sin avisar", async () => {
      const r = await db.reminder.findFirstOrThrow({ where: { patientId: A.patientId, medicationId: { not: null } } });
      await db.medication.update({ where: { id: r.medicationId! }, data: { status: "COMPLETED", endedOn: day("2026-12-30") } });
      expect(await reminders.runDueReminders(new Date("2026-12-31T12:01:00Z"))).toBe(0);
      expect(await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ enabled: false });
    });

    it("respeta la preferencia: con los recordatorios apagados no se crea la notificación", async () => {
      await notifications.savePreferences(A.userId, { ...notifications.DEFAULT_PREFERENCES, reminders: false });
      const now = new Date("2026-12-29T11:00:00Z");
      await reminders.createReminder(A.patientId, A.userId, rem({ type: "STUDY", title: "Ecografía", frequency: "ONCE", startDate: day("2026-12-29") }), now);
      expect(await reminders.runDueReminders(new Date("2026-12-29T12:00:10Z"))).toBe(0);
      await notifications.savePreferences(A.userId, notifications.DEFAULT_PREFERENCES);
    });

    it("aislamiento: B no ve, cambia ni borra recordatorios de A", async () => {
      const r = (await reminders.createReminder(A.patientId, A.userId, rem({ type: "CHECKUP", title: "Privado" }))) as { ok: true; id: string };
      expect(await reminders.getReminder(B.patientId, r.id)).toBeNull();
      expect(await reminders.setReminderEnabled(B.patientId, r.id, false)).toBe(false);
      expect(await reminders.deleteReminder(B.patientId, r.id)).toBe(false);
      expect((await reminders.updateReminder(B.patientId, r.id, rem({ type: "CHECKUP", title: "Hack" }))).ok).toBe(false);
      expect((await db.reminder.findUniqueOrThrow({ where: { id: r.id } })).title).toBe("Privado");
    });
  });

  describe("cola de trabajos", () => {
    it("SKIP LOCKED: dos workers nunca toman el mismo trabajo", async () => {
      await db.job.deleteMany({});
      for (let i = 0; i < 6; i++) await queue.enqueueJob("reminders.tick", {}, { dedupeKey: `t-${i}` });
      const [w1, w2] = await Promise.all([queue.claimJobs(4, "w1"), queue.claimJobs(4, "w2")]);
      const ids = [...w1, ...w2].map((j) => j.id);
      expect(ids).toHaveLength(6);
      expect(new Set(ids).size).toBe(6);
      expect(await queue.claimJobs(4, "w3")).toHaveLength(0);
    });

    it("la clave de deduplicación evita encolar dos veces", async () => {
      expect(await queue.enqueueJob("reminders.tick", {}, { dedupeKey: "unico" })).not.toBeNull();
      expect(await queue.enqueueJob("reminders.tick", {}, { dedupeKey: "unico" })).toBeNull();
    });

    it("reintenta con espera y marca FALLIDO al agotar los intentos; los demás siguen", async () => {
      await db.job.deleteMany({});
      const original = handlers["alerts.access-expiry"];
      handlers["alerts.access-expiry"] = async () => {
        throw new Error("falla simulada");
      };
      try {
        const bad = await queue.enqueueJob("alerts.access-expiry", {}, { maxAttempts: 2 });
        const good = await queue.enqueueJob("reminders.tick", {});
        expect(await worker.drainJobs({ concurrency: 5 })).toBe(2);
        expect(await db.job.findUniqueOrThrow({ where: { id: good! } })).toMatchObject({ status: "DONE" });
        const b1 = await db.job.findUniqueOrThrow({ where: { id: bad! } });
        expect(b1).toMatchObject({ status: "QUEUED", attempts: 1 });
        expect(b1.lastError).toMatch(/falla simulada/);
        expect(b1.runAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
        // Vence la espera: segundo intento, último.
        await db.job.update({ where: { id: bad! }, data: { runAt: new Date() } });
        await worker.drainJobs();
        expect(await db.job.findUniqueOrThrow({ where: { id: bad! } })).toMatchObject({ status: "FAILED", attempts: 2 });
      } finally {
        handlers["alerts.access-expiry"] = original;
      }
    });

    it("un trabajo trabado (worker caído) se vuelve a tomar", async () => {
      await db.job.deleteMany({});
      const id = await queue.enqueueJob("reminders.tick", {});
      await queue.claimJobs(1, "caido");
      expect(await queue.claimJobs(1, "otro")).toHaveLength(0);
      await db.job.update({ where: { id: id! }, data: { lockedAt: new Date(Date.now() - 11 * 60_000) } });
      expect((await queue.claimJobs(1, "otro")).map((j) => j.id)).toEqual([id]);
    });

    it("los periódicos se encolan una vez por minuto aunque haya varias instancias", async () => {
      await db.job.deleteMany({});
      const t = new Date("2026-12-29T12:05:00Z");
      await Promise.all([worker.enqueuePeriodic(t), worker.enqueuePeriodic(t)]);
      expect((await db.job.findMany({ select: { type: true } })).map((j) => j.type).sort()).toEqual(["alerts.access-expiry", "reminders.tick"]);
    });
  });

  describe("importación masiva con errores parciales", () => {
    let batchId: string;

    it("cada archivo tiene su propio estado; uno roto no cancela los demás", async () => {
      await db.job.deleteMany({});
      await db.notification.deleteMany({});
      const good1 = labPdf([["Glucosa", "92 mg/dL", "70 - 110"], ["Colesterol total", "185 mg/dL", "< 200"]], "Analisis uno");
      const good2 = labPdf([["Hemoglobina", "14.5 g/dL", "13 - 17"]], "Analisis dos");
      const plain = makePdf("Informe de ecografia", "Sin hallazgos", [], "Texto", "Centro Demo");
      const files = [
        file("analisis-1.pdf", good1),
        file("vacio.pdf", Buffer.alloc(0)),
        file("analisis-2.pdf", good2),
        file("texto.pdf", Buffer.from("esto no es un PDF")),
        file("ecografia.pdf", plain),
        file("repetido.pdf", good1),
      ];
      const b = await imports.createImportBatch(A.patientId, A.userId, files, false);
      expect(b.ok).toBe(true);
      batchId = (b as { batchId: string }).batchId;
      const outcomes = [];
      for (const [i, f] of files.entries()) outcomes.push(await imports.uploadImportItem(A.patientId, A.userId, batchId, i, f));
      expect(outcomes.map((o) => o?.status)).toEqual(["UPLOADED", "REJECTED", "UPLOADED", "REJECTED", "UPLOADED", "DUPLICATE"]);
      expect(await db.auditEvent.count({ where: { action: "IMPORT_STARTED", subjectPatientId: A.patientId } })).toBe(1);

      expect(await imports.finishImportUpload(A.patientId, batchId)).toBe(true);
      // Las cargas no procesan nada en la request: quedan en la cola.
      expect(await db.job.count({ where: { type: "document.process", status: "QUEUED" } })).toBe(3);
      const mid = await imports.importBatchSummary(batchId);
      expect(mid).toMatchObject({ total: 6, inProgress: 3, finished: false });
      expect(await db.notification.count({ where: { userId: A.userId, type: "IMPORT_FINISHED" } })).toBe(0);
    });

    it("el worker procesa cada documento por separado y el resumen cuenta todo", async () => {
      await worker.drainJobs({ concurrency: 2 });
      const s = await imports.importBatchSummary(batchId);
      expect(s).toMatchObject({ total: 6, done: 6, inProgress: 0, finished: true, duplicates: 1 });
      expect(s!.failed).toBe(2); // vacío + no-PDF
      expect(s!.needsReview).toBeGreaterThanOrEqual(2); // los análisis con resultados detectados
      expect(s!.processed).toBe(3);
      // Un solo aviso para toda la importación (sin spam por archivo).
      const n = await db.notification.findMany({ where: { userId: A.userId } });
      expect(n.map((x) => x.type)).toEqual(["IMPORT_FINISHED"]);
      expect(n[0]!.href).toBe(`/patient/imports/${batchId}`);
      // Los resultados detectados NO se confirman solos.
      expect(await db.medicalMeasurement.count({ where: { patientId: A.patientId, reviewStatus: "CONFIRMED" } })).toBe(0);
    });

    it("una falla del procesamiento de un documento no afecta al resto del lote", async () => {
      const original = handlers["document.process"];
      const b = (await imports.createImportBatch(A.patientId, A.userId, [{ name: "a.pdf", size: 1 }, { name: "b.pdf", size: 1 }], true)) as { batchId: string };
      const one = labPdf([["Glucosa", "101 mg/dL", "70 - 110"]], "Analisis tres");
      const two = labPdf([["Glucosa", "97 mg/dL", "70 - 110"]], "Analisis cuatro");
      await imports.uploadImportItem(A.patientId, A.userId, b.batchId, 0, file("a.pdf", one));
      await imports.uploadImportItem(A.patientId, A.userId, b.batchId, 1, file("b.pdf", two));
      await imports.finishImportUpload(A.patientId, b.batchId);
      const jobs = await db.job.findMany({ where: { type: "document.process", status: "QUEUED" }, orderBy: { createdAt: "asc" } });
      const brokenFile = String((jobs[0]!.payload as { fileId: string }).fileId);
      handlers["document.process"] = async (job) => {
        if (job.payload.fileId === brokenFile) throw new Error("motor caído");
        return original(job);
      };
      try {
        await db.job.updateMany({ where: { id: jobs[0]!.id }, data: { maxAttempts: 1 } });
        await worker.drainJobs();
      } finally {
        handlers["document.process"] = original;
      }
      expect(await db.job.findUniqueOrThrow({ where: { id: jobs[0]!.id } })).toMatchObject({ status: "FAILED" });
      expect(await db.job.findUniqueOrThrow({ where: { id: jobs[1]!.id } })).toMatchObject({ status: "DONE" });
      const s = await imports.importBatchSummary(b.batchId);
      expect(s!.inProgress).toBe(1); // el caído queda pendiente; el original del archivo se guardó igual
      expect(s!.needsReview + s!.confirmed + s!.processed).toBeGreaterThanOrEqual(1);
    });

    it("límite de archivos y aislamiento entre pacientes", async () => {
      expect((await imports.createImportBatch(A.patientId, A.userId, Array.from({ length: 51 }, (_, i) => ({ name: `${i}.pdf`, size: 1 })), false)).ok).toBe(false);
      expect(await imports.getImportBatch(B.patientId, batchId)).toBeNull();
      expect((await imports.listImportBatches(B.patientId)).length).toBe(0);
      const bB = (await imports.createImportBatch(B.patientId, B.userId, [{ name: "x.pdf", size: 10 }], false)) as { batchId: string };
      // A no puede subir archivos al lote de B.
      expect(await imports.uploadImportItem(A.patientId, A.userId, bB.batchId, 0, file("x.pdf", labPdf([["Glucosa", "90 mg/dL", "70 - 110"]])))).toBeNull();
      expect(await imports.finishImportUpload(A.patientId, bB.batchId)).toBe(false);
    });
  });

  describe("métricas manuales y procedencia", () => {
    it("se guardan aparte, marcadas como del paciente, y validan rangos", async () => {
      const ok = await metrics.addMetric(A.patientId, A.userId, { type: "GLUCOSE", value: 98, value2: null, measuredAt: new Date("2026-12-20T11:00:00Z"), note: "en ayunas" });
      expect(ok.ok).toBe(true);
      expect((await metrics.addMetric(A.patientId, A.userId, { type: "BLOOD_PRESSURE", value: 128, value2: 82, measuredAt: new Date("2026-12-20T11:00:00Z"), note: null })).ok).toBe(true);
      expect((await metrics.addMetric(A.patientId, A.userId, { type: "HEART_RATE", value: 900, value2: null, measuredAt: new Date(), note: null })).ok).toBe(false);
      const row = await db.personalMetric.findFirstOrThrow({ where: { patientId: A.patientId, type: "GLUCOSE" } });
      expect(row.source).toBe("PATIENT");
      expect(row.unit).toBe("mg/dL");
    });

    it("nunca se mezclan en la serie de laboratorio ni en el asistente como resultado de laboratorio", async () => {
      // Glucosa de laboratorio confirmada.
      await db.medicalMeasurement.updateMany({ where: { patientId: A.patientId, normalizedKey: "glucose" }, data: { reviewStatus: "CONFIRMED" } });
      const lab = await measurements.getIndicatorSeries({ patientId: A.patientId }, "glucose");
      expect(lab.length).toBeGreaterThan(0);
      expect(lab.every((p) => p.record)).toBe(true); // cada punto de laboratorio viene de un estudio
      expect(lab.some((p) => Number(p.valueNumeric) === 98)).toBe(false);
      const manual = await metrics.metricSeries(A.patientId, "GLUCOSE");
      expect(manual.map((m) => Number(m.value))).toEqual([98]);
      const corpus = await loadCorpus({ viewer: "patient", patientId: A.patientId });
      expect(corpus.some((c) => c.kind === "measurement" && c.title.includes("98"))).toBe(false);
    });

    it("médicos e invitados no leen métricas manuales (no son un recurso autorizable todavía)", async () => {
      const { readFileSync } = await import("node:fs");
      // Ninguna vista de terceros (ni el asistente) consulta la tabla de mediciones manuales.
      for (const f of ["src/server/access/doctor-view.ts", "src/server/sharing/guest.ts", "src/server/sharing/emergency.ts", "src/server/assistant/corpus.ts"]) {
        expect(readFileSync(f, "utf8")).not.toMatch(/personalMetric/);
      }
    });

    it("aislamiento: B no ve ni borra mediciones de A", async () => {
      const row = await db.personalMetric.findFirstOrThrow({ where: { patientId: A.patientId } });
      expect((await metrics.listMetrics(B.patientId)).length).toBe(0);
      expect(await metrics.metricSummaries(B.patientId)).toEqual([]);
      await metrics.deleteMetric(B.patientId, B.userId, row.id);
      expect(await db.personalMetric.findUnique({ where: { id: row.id } })).not.toBeNull();
    });
  });

  describe("notificaciones", () => {
    it("deduplica por clave y respeta la categoría apagada", async () => {
      await db.notification.deleteMany({});
      const input = { type: "DOCUMENT_PROCESSED" as const, title: "Tu estudio terminó de procesarse.", dedupeKey: "x:1" };
      expect(await notifications.notify(A.userId, "processing", input)).not.toBeNull();
      expect(await notifications.notify(A.userId, "processing", input)).toBeNull();
      await notifications.savePreferences(A.userId, { ...notifications.DEFAULT_PREFERENCES, processingAlerts: false });
      expect(await notifications.notify(A.userId, "processing", { ...input, dedupeKey: "x:2" })).toBeNull();
      await notifications.savePreferences(A.userId, notifications.DEFAULT_PREFERENCES);
      expect(await notifications.unreadCount(A.userId)).toBe(1);
    });

    it("email: apagado por defecto, genérico y con límite diario", async () => {
      await db.notification.deleteMany({});
      await notifications.notify(A.userId, "processing", { type: "DOCUMENT_PROCESSED", title: "uno" });
      expect(await db.notification.count({ where: { userId: A.userId, emailedAt: { not: null } } })).toBe(0);
      await notifications.savePreferences(A.userId, { ...notifications.DEFAULT_PREFERENCES, email: true });
      for (let i = 0; i < notifications.MAX_EMAILS_PER_DAY + 3; i++) await notifications.notify(A.userId, "processing", { type: "DOCUMENT_PROCESSED", title: `n${i}` });
      expect(await db.notification.count({ where: { userId: A.userId, emailedAt: { not: null } } })).toBe(notifications.MAX_EMAILS_PER_DAY);
      await notifications.savePreferences(A.userId, notifications.DEFAULT_PREFERENCES);
    });

    it("marcar como leídas y abrir sólo las propias", async () => {
      const mine = await db.notification.findFirstOrThrow({ where: { userId: A.userId } });
      expect(await notifications.openNotification(B.userId, mine.id)).toBeNull();
      await notifications.markRead(B.userId, "all");
      expect(await notifications.unreadCount(A.userId)).toBeGreaterThan(0);
      await notifications.markRead(A.userId, "all");
      expect(await notifications.unreadCount(A.userId)).toBe(0);
    });

    it("«Dr. X solicitó acceso»: aviso al paciente al pedir acceso", async () => {
      await db.notification.deleteMany({});
      const { code } = await generateLinkCode(A.patientId);
      expect((await requests.createAccessRequest(D.userId, { code, message: null, requested: [] })).ok).toBe(true);
      const n = await db.notification.findMany({ where: { userId: A.userId, type: "ACCESS_REQUEST" } });
      expect(n).toHaveLength(1);
      expect(n[0]!.title).toMatch(/solicitó acceso/);
    });

    it("«Tu acceso temporal vence dentro de una hora» — una sola vez", async () => {
      await db.notification.deleteMany({});
      const link = await links.createShareLink(A.patientId, A.userId, { resources: [{ type: "HEALTH_SECTION", key: "GENERAL" }], duration: "1h", customUntil: null, label: "Guardia", pin: { mode: "none" } });
      expect(link.ok).toBe(true);
      const at = new Date(Date.now() + 5 * 60_000);
      expect(await runAccessExpiryAlerts(at)).toBe(1);
      expect(await runAccessExpiryAlerts(new Date(at.getTime() + 60_000))).toBe(0);
      const n = await db.notification.findFirstOrThrow({ where: { userId: A.userId, type: "ACCESS_EXPIRING" } });
      expect(n.title).toMatch(/Tu acceso temporal «Guardia» vence/);
      // Con un aviso de 15 minutos todavía no corresponde avisarle a B.
      await notifications.savePreferences(B.userId, { ...notifications.DEFAULT_PREFERENCES, accessExpiryLeadMinutes: 15 });
      await links.createShareLink(B.patientId, B.userId, { resources: [{ type: "HEALTH_SECTION", key: "GENERAL" }], duration: "1h", customUntil: null, label: null, pin: { mode: "none" } });
      expect(await runAccessExpiryAlerts(at)).toBe(0);
    });
  });

  describe("agenda y próximos controles", () => {
    it("registra un control por mes, sin fecha exacta, y lo muestra como próximo", async () => {
      const now = new Date("2026-12-29T15:00:00Z");
      const r = await calendar.createEvent(A.patientId, A.userId, { type: "CHECKUP", title: "Control cardiológico", date: day("2027-02-17"), time: "10:00", precision: "MONTH", professionalName: null, institution: null, notes: null, remindAt: "09:00" }, now);
      expect(r.ok).toBe(true);
      const ev = await db.healthEvent.findUniqueOrThrow({ where: { id: (r as { id: string }).id }, include: { reminders: true } });
      expect(ev.date.toISOString()).toBe("2027-02-01T00:00:00.000Z");
      expect(ev.time).toBeNull();
      expect(ev.reminders).toHaveLength(1);
      expect(ev.reminders[0]!.frequency).toBe("ONCE");
      const agenda = await calendar.getAgenda(A.patientId, now);
      const item = agenda.upcoming.find((i) => i.eventId === ev.id)!;
      expect(item).toMatchObject({ kind: "CHECKUP", precision: "MONTH", title: "Control cardiológico" });
      // El aviso habla del control, sin recomendar nada.
      expect(await reminders.runDueReminders(new Date("2027-02-01T12:00:30Z"))).toBeGreaterThanOrEqual(1);
      const n = await db.notification.findFirstOrThrow({ where: { userId: A.userId, type: "REMINDER", title: { contains: "cardiológico" } } });
      expect(n.title).toBe("Control: Control cardiológico — febrero de 2027");
    });

    it("aislamiento: B no ve ni borra eventos de A", async () => {
      const ev = await db.healthEvent.findFirstOrThrow({ where: { patientId: A.patientId } });
      expect((await calendar.getAgenda(B.patientId)).upcoming.some((i) => i.eventId === ev.id)).toBe(false);
      expect(await calendar.deleteEvent(B.patientId, ev.id)).toBe(false);
      expect(await calendar.deleteEvent(A.patientId, ev.id)).toBe(true);
    });
  });
});
