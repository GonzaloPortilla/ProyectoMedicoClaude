/**
 * FLUJO DE REGRESIÓN OBLIGATORIO (no puede romperse por ninguna implementación de las Fases 6–10):
 *
 * Martín genera código. Dr. Pérez solicita Laboratorio + Cardiología + Medicación. Martín
 * autoriza durante 7 días y permite informes. Dr. Pérez ve exclusivamente lo autorizado.
 * Dr. Pérez abre un PDF. Dr. Pérez crea informe. Martín ve todo en Actividad. Martín revoca.
 * Dr. Pérez pierde inmediatamente el acceso. El intento posterior queda auditado.
 *
 * Fase 10: Martín además administra a una persona a cargo; nada de eso puede filtrarse al médico.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { file, PDF_BYTES, TRUNCATE_ALL } from "../helpers/fixtures";
import { requestFile, verifiedDoctor, verifiedPatient } from "../helpers/users";
import type { ResourceRef } from "@/features/access/resources";

const hasDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasDb)("regresión: Martín y el Dr. Pérez", async () => {
  const { db } = await import("@/server/db");
  const { createSession } = await import("@/server/auth/session");
  const { generateLinkCode } = await import("@/server/access/codes");
  const requests = await import("@/server/access/requests");
  const { getDoctorAccess } = await import("@/server/access/policy");
  const view = await import("@/server/access/doctor-view");
  const records = await import("@/server/medical/records");
  const reports = await import("@/server/medical/reports");
  const health = await import("@/server/medical/health");
  const { listActivity } = await import("@/server/audit/activity");
  const links = await import("@/server/persons/links");

  const LAB: ResourceRef = { type: "RECORD_CATEGORY", key: "laboratorio" };
  const CARDIO: ResourceRef = { type: "RECORD_CATEGORY", key: "cardiologia" };
  const MEDS: ResourceRef = { type: "HEALTH_SECTION", key: "MEDICATIONS" };

  let martin: { userId: string; patientId: string };
  let perez: { userId: string; token: string };
  let hijo: string;
  const files: Record<string, string> = {};
  const recs: Record<string, string> = {};
  let grantId: string;

  async function addRecord(patientId: string, userId: string, slug: string, title: string) {
    const r = await records.createRecord(patientId, { userId, source: "PATIENT" }, { title, occurredOn: new Date("2026-05-01"), categorySlug: slug, specialty: null, institution: null, professionalName: null, description: null, tags: [] }, file(`${slug}.pdf`, PDF_BYTES));
    if (!r.ok) throw new Error(r.error);
    recs[title] = r.data.recordId;
    files[title] = (await db.medicalFile.findFirstOrThrow({ where: { recordId: r.data.recordId } })).id;
  }

  beforeAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
    martin = await verifiedPatient("martin@test.local", "Prueba1234", { firstName: "Martín", lastName: "Demo" });
    const d = await verifiedDoctor("perez@test.local", "MN-123456");
    perez = { userId: d.userId, token: (await createSession(d.userId)).token };
    await addRecord(martin.patientId, martin.userId, "laboratorio", "Hemograma");
    await addRecord(martin.patientId, martin.userId, "cardiologia", "Ecocardiograma");
    await addRecord(martin.patientId, martin.userId, "salud-mental", "Sesión de terapia");
    await health.addHealthEntry(martin.patientId, { userId: martin.userId, source: "PATIENT" }, "medication", { name: "Enalapril", dosage: "10 mg", frequency: null, startedOn: null });
    await health.addHealthEntry(martin.patientId, { userId: martin.userId, source: "PATIENT" }, "allergy", { name: "Penicilina", severity: "SEVERE", reaction: null });
    // Fase 10: persona a cargo activa de Martín, con sus propios estudios.
    const admin = await db.user.create({ data: { email: "adm@test.local", passwordHash: "x", firstName: "A", lastName: "D", roles: { create: { role: "ADMIN" } } } });
    const dep = await links.createDependent(martin.userId, { firstName: "Hijo", lastName: "Demo", dateOfBirth: null, sex: null, relationship: "PARENT", evidenceType: null, note: null });
    if (!dep.ok) throw new Error(dep.error);
    hijo = dep.patientId;
    await links.decideLink(admin.id, dep.linkId, "verify", null);
    await links.acceptLink(martin.userId, dep.linkId);
    await addRecord(hijo, martin.userId, "laboratorio", "Laboratorio del hijo");
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it("1. Martín genera código y el Dr. Pérez solicita Laboratorio + Cardiología + Medicación", async () => {
    const { code } = await generateLinkCode(martin.patientId);
    const req = await requests.createAccessRequest(perez.userId, { code, message: "Control cardiológico", requested: [LAB, CARDIO, MEDS] });
    if (!req.ok) throw new Error(req.error);
    // Sin aprobar no hay acceso.
    expect(await getDoctorAccess(perez.userId, martin.patientId)).toBeNull();
    // 2. Martín autoriza durante 7 días y permite informes.
    const g = await requests.approveRequest(martin.patientId, martin.userId, req.data.requestId, { resources: [LAB, CARDIO, MEDS], allowCreate: true, allowUpload: false, expiresAt: new Date(Date.now() + 7 * 86_400_000) });
    if (!g.ok) throw new Error(g.error);
    grantId = g.data.grantId;
    const grant = await db.accessGrant.findUniqueOrThrow({ where: { id: grantId } });
    expect(Math.round((grant.expiresAt!.getTime() - Date.now()) / 86_400_000)).toBe(7);
  });

  it("3. el Dr. Pérez ve exclusivamente lo autorizado", async () => {
    const access = (await getDoctorAccess(perez.userId, martin.patientId))!;
    expect(access).not.toBeNull();
    const titles = (await view.getTimelineForDoctor(access)).map((t) => t.title);
    expect(titles.sort()).toEqual(["Ecocardiograma", "Hemograma"]);
    expect(await view.getRecordForDoctor(access, recs["Sesión de terapia"]!)).toBeNull();
    const overview = await view.getPatientOverviewForDoctor(access);
    expect(overview.medications?.map((m) => m.name)).toEqual(["Enalapril"]);
    expect(overview.allergies).toBeNull(); // no autorizado
    // La persona a cargo de Martín es invisible para el médico.
    expect(await getDoctorAccess(perez.userId, hijo)).toBeNull();
    expect(await view.getRecordForDoctor(access, recs["Laboratorio del hijo"]!)).toBeNull();
    expect((await requestFile(perez.token, perez.userId, files["Laboratorio del hijo"]!)).status).toBe(404);
  });

  it("4. el Dr. Pérez abre un PDF autorizado (y no uno no autorizado)", async () => {
    const ok = await requestFile(perez.token, perez.userId, files["Hemograma"]!);
    expect(ok.status).toBe(200);
    expect(ok.file?.mimeType).toBe("application/pdf");
    expect((await requestFile(perez.token, perez.userId, files["Sesión de terapia"]!)).status).toBe(404);
  });

  it("5. el Dr. Pérez crea un informe (con su ficha profesional estructurada)", async () => {
    const access = (await getDoctorAccess(perez.userId, martin.patientId))!;
    const r = await reports.createReport(access, { categorySlug: "cardiologia", title: "Informe cardiológico", content: "Ecocardiograma dentro de parámetros normales." });
    if (!r.ok) throw new Error(r.error);
    const rep = await db.medicalReport.findUniqueOrThrow({ where: { id: r.data.reportId }, include: { professional: true, record: true } });
    expect(rep.record.source).toBe("DOCTOR");
    expect(rep.professional).toMatchObject({ licenseNumber: "MN-123456", doctorUserId: perez.userId });
    expect(rep.patientId).toBe(martin.patientId);
  });

  it("6. Martín ve todo en Actividad", async () => {
    const actions = (await db.auditEvent.findMany({ where: { subjectPatientId: martin.patientId }, select: { action: true } })).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["ACCESS_REQUESTED", "ACCESS_GRANTED", "FILE_VIEWED", "REPORT_CREATED"]));
    const { items } = await listActivity({ userId: martin.userId, patientId: martin.patientId, filter: "doctors" });
    const texts = items.map((i) => i.text).join(" | ");
    expect(texts).toMatch(/Autorizaste/);
    expect(texts).toMatch(/Pérez|MN-123456|Doc/);
    expect(items.length).toBeGreaterThanOrEqual(4);
  });

  it("7. Martín revoca y el Dr. Pérez pierde inmediatamente el acceso", async () => {
    expect(await requests.revokeGrant(martin.patientId, martin.userId, grantId)).toBe(true);
    expect(await getDoctorAccess(perez.userId, martin.patientId)).toBeNull();
    expect((await requestFile(perez.token, perez.userId, files["Hemograma"]!)).status).toBe(404);
  });

  it("8. el intento posterior queda auditado", async () => {
    const denied = await db.auditEvent.findFirst({ where: { action: "ACCESS_DENIED", actorUserId: perez.userId, subjectPatientId: martin.patientId }, orderBy: { seq: "desc" } });
    expect(denied).not.toBeNull();
    expect(denied!.outcome).toBe("DENIED");
    const { items } = await listActivity({ userId: martin.userId, patientId: martin.patientId, filter: "doctors" });
    expect(items.some((i) => /sin una autorización vigente/.test(i.text))).toBe(true);
  });
});
