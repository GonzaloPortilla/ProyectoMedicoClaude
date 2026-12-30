/**
 * FASE 10 — Familia, instituciones, portabilidad e interoperabilidad.
 *
 * Personas a cargo y vínculos (PENDING → VERIFIED → ACTIVE → REVOKED), permisos por
 * capacidad, aislamiento, catálogo de instituciones y profesionales, procedencia,
 * exportación (JSON / ZIP / FHIR experimental), eliminación de cuenta por categorías y
 * conectores simulados (idempotencia y versiones).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { file, PDF_BYTES, TRUNCATE_ALL } from "../helpers/fixtures";
import { requestFile, verifiedDoctor, verifiedPatient } from "../helpers/users";

const hasDb = !!process.env.TEST_DATABASE_URL;

async function readStream(s: ReadableStream<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  const reader = s.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Valida el ZIP con un lector independiente (zipfile de Python, CRC incluido). */
function inspectZip(buf: Buffer): { names: string[]; read: (n: string) => string } {
  const dir = mkdtempSync(path.join(tmpdir(), "vitalia-zip-"));
  const zip = path.join(dir, "x.zip");
  writeFileSync(zip, buf);
  const out = execFileSync("python3", ["-I", "-c", "import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);bad=z.testzip();print(json.dumps({'bad':bad,'names':z.namelist()}))", zip]).toString();
  const parsed = JSON.parse(out) as { bad: string | null; names: string[] };
  if (parsed.bad) throw new Error(`CRC inválido en ${parsed.bad}`);
  return { names: parsed.names, read: (n) => execFileSync("python3", ["-I", "-c", "import sys,zipfile;sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode('utf-8'))", zip, n]).toString() };
}

describe.skipIf(!hasDb)("Fase 10", async () => {
  const { db } = await import("@/server/db");
  const { createSession } = await import("@/server/auth/session");
  const access = await import("@/server/persons/access");
  const links = await import("@/server/persons/links");
  const records = await import("@/server/medical/records");
  const health = await import("@/server/medical/health");
  const { findAccessibleFile } = await import("@/server/files/access");

  type P = { userId: string; patientId: string };
  let M: P, PA: P, X: P, ADMIN: string;
  let hijo: string, martinLink: string;

  async function adminUser() {
    const u = await db.user.create({ data: { email: "admin@test.local", passwordHash: "x", firstName: "Ad", lastName: "Min", emailVerifiedAt: new Date(), roles: { create: { role: "ADMIN" } } } });
    return u.id;
  }

  beforeAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
    M = await verifiedPatient("martin@test.local", "Prueba1234", { firstName: "Martín", lastName: "Prueba" });
    PA = await verifiedPatient("paula@test.local", "Prueba1234", { firstName: "Paula", lastName: "Prueba" });
    X = await verifiedPatient("extra@test.local", "Prueba1234", { firstName: "Extra", lastName: "Ajeno" });
    ADMIN = await adminUser();
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  describe("cuenta ≠ persona", () => {
    it("el registro crea la persona titular con el nombre de la cuenta", async () => {
      const p = await db.patientProfile.findUniqueOrThrow({ where: { id: M.patientId } });
      expect(p).toMatchObject({ userId: M.userId, firstName: "Martín", lastName: "Prueba" });
    });
  });

  describe("persona a cargo y estados del vínculo", () => {
    it("crear una persona a cargo deja el vínculo PENDING y SIN acceso", async () => {
      const r = await links.createDependent(M.userId, { firstName: "Hijo", lastName: "Prueba", dateOfBirth: new Date("2016-08-20"), sex: "MALE", relationship: "PARENT", evidenceType: "Partida de nacimiento", note: null });
      if (!r.ok) throw new Error(r.error);
      hijo = r.patientId;
      martinLink = r.linkId;
      const p = await db.patientProfile.findUniqueOrThrow({ where: { id: hijo } });
      expect(p.userId).toBeNull();
      expect((await db.caregiverLink.findUniqueOrThrow({ where: { id: martinLink } })).status).toBe("PENDING");
      expect(await access.resolvePersonAccess(M.userId, hijo)).toBeNull();
      expect((await access.accountPersons(M.userId)).map((x) => x.patientId)).toEqual([M.patientId]);
    });
    it("no se puede aceptar un vínculo que no fue verificado", async () => {
      expect((await links.acceptLink(M.userId, martinLink)).ok).toBe(false);
    });
    it("la base exige método y fecha de verificación para estados verificados", async () => {
      await expect(db.caregiverLink.update({ where: { id: martinLink }, data: { status: "ACTIVE" } })).rejects.toThrow();
    });
    it("nadie verifica su propio vínculo y rechazar exige motivo", async () => {
      expect((await links.decideLink(M.userId, martinLink, "verify", null)).ok).toBe(false);
      expect((await links.decideLink(ADMIN, martinLink, "reject", "  ")).ok).toBe(false);
    });
    it("verificado por administración todavía no da acceso hasta que el responsable acepta", async () => {
      expect((await links.decideLink(ADMIN, martinLink, "verify", null)).ok).toBe(true);
      expect(await access.resolvePersonAccess(M.userId, hijo)).toBeNull();
      expect((await links.acceptLink(PA.userId, martinLink)).ok).toBe(false); // otra cuenta no puede aceptarlo
      expect((await links.acceptLink(M.userId, martinLink)).ok).toBe(true);
      const a = await access.resolvePersonAccess(M.userId, hijo);
      expect(a?.own).toBe(false);
      expect([...a!.caps].sort()).toEqual(["edit", "manage", "share", "view"]);
      expect((await access.accountPersons(M.userId)).map((x) => x.patientId)).toEqual([M.patientId, hijo]);
    });
    it("un solo vínculo abierto por par cuenta–persona", async () => {
      await expect(db.caregiverLink.create({ data: { patientId: hijo, accountUserId: M.userId, relationship: "PARENT" } })).rejects.toThrow();
    });
    it("cada transición queda auditada", async () => {
      const actions = (await db.auditEvent.findMany({ where: { subjectPatientId: hijo }, select: { action: true } })).map((e) => e.action);
      expect(actions).toEqual(expect.arrayContaining(["PERSON_CREATED", "CAREGIVER_LINK_REQUESTED", "CAREGIVER_LINK_VERIFIED", "CAREGIVER_LINK_ACTIVATED"]));
    });
  });

  describe("varios responsables, permisos y aislamiento", () => {
    let paulaLink: string;
    it("un responsable que gestiona propone a otro: queda PENDING (lo verifica administración)", async () => {
      const r = await links.inviteResponsible(M.userId, hijo, { email: "paula@test.local", relationship: "PARENT", perms: { canView: true, canEdit: false, canShare: false, canManage: false }, evidenceType: null });
      if (!r.ok) throw new Error(r.error);
      paulaLink = r.linkId;
      expect((await db.caregiverLink.findUniqueOrThrow({ where: { id: paulaLink } })).status).toBe("PENDING");
      expect(await access.canAccessPerson(PA.userId, hijo, "view")).toBe(false);
    });
    it("un email inexistente responde igual que uno inválido (no revela cuentas)", async () => {
      const r = await links.inviteResponsible(M.userId, hijo, { email: "nadie@test.local", relationship: "PARENT", perms: { canView: true, canEdit: false, canShare: false, canManage: false }, evidenceType: null });
      expect(r).toMatchObject({ ok: false, field: "email" });
    });
    it("permisos por capacidad: sólo ver no permite cargar, compartir ni gestionar", async () => {
      await links.decideLink(ADMIN, paulaLink, "verify", null);
      await links.acceptLink(PA.userId, paulaLink);
      expect(await access.canAccessPerson(PA.userId, hijo, "view")).toBe(true);
      for (const cap of ["edit", "share", "manage"] as const) expect(await access.canAccessPerson(PA.userId, hijo, cap)).toBe(false);
      // Sin "manage" no puede sumar responsables.
      expect((await links.inviteResponsible(PA.userId, hijo, { email: "extra@test.local", relationship: "OTHER", perms: { canView: true, canEdit: true, canShare: true, canManage: true }, evidenceType: null })).ok).toBe(false);
    });
    it("un responsable nunca ve el perfil PROPIO del otro responsable", async () => {
      expect(await access.resolvePersonAccess(PA.userId, M.patientId)).toBeNull();
      expect(await access.resolvePersonAccess(M.userId, PA.patientId)).toBeNull();
      expect(await access.resolvePersonAccess(X.userId, hijo)).toBeNull();
    });
    it("archivos: el responsable activo los abre; un tercero no", async () => {
      const r = await records.createRecord(hijo, { userId: M.userId, source: "PATIENT" }, { title: "Control pediátrico", occurredOn: new Date("2026-08-25"), categorySlug: "pediatria", specialty: null, institution: null, professionalName: null, description: null, tags: [] }, file("control.pdf", PDF_BYTES));
      if (!r.ok) throw new Error(r.error);
      const f = await db.medicalFile.findFirstOrThrow({ where: { recordId: r.data.recordId } });
      expect(await findAccessibleFile({ id: PA.userId, roles: ["PATIENT"] }, f.id)).not.toBeNull();
      expect(await findAccessibleFile({ id: X.userId, roles: ["PATIENT"] }, f.id)).toBeNull();
      const xs = await createSession(X.userId);
      expect((await requestFile(xs.token, X.userId, f.id)).status).toBe(404);
    });
    it("avisos de una persona sin cuenta van a sus responsables activos", async () => {
      expect((await access.notificationTargets(hijo)).sort()).toEqual([M.userId, PA.userId].sort());
      expect(await access.notificationTargets(hijo, "share")).toEqual([M.userId]);
      expect(await access.notificationTargets(M.patientId)).toEqual([M.userId]);
    });
    it("un corresponsable activo no puede quitar a otro activo", async () => {
      expect((await links.revokeLink(M.userId, paulaLink, null)).ok).toBe(false);
    });
    it("el propio responsable puede irse y pierde el acceso de inmediato (también la sesión que lo miraba)", async () => {
      const s = await createSession(PA.userId);
      const session = await db.session.findFirstOrThrow({ where: { userId: PA.userId }, orderBy: { createdAt: "desc" } });
      expect((await links.switchActivePerson(PA.userId, session.id, hijo)).ok).toBe(true);
      expect((await db.session.findUniqueOrThrow({ where: { id: session.id } })).activePatientId).toBe(hijo);
      expect((await links.revokeLink(PA.userId, paulaLink, null)).ok).toBe(true);
      expect(await access.canAccessPerson(PA.userId, hijo, "view")).toBe(false);
      expect((await db.session.findUniqueOrThrow({ where: { id: session.id } })).activePatientId).toBeNull();
      void s;
    });
    it("no se puede cambiar a un perfil sin vínculo activo", async () => {
      const session = await db.session.findFirstOrThrow({ where: { userId: X.userId } });
      expect((await links.switchActivePerson(X.userId, session.id, hijo)).ok).toBe(false);
      expect((await links.switchActivePerson(X.userId, session.id, M.patientId)).ok).toBe(false);
    });
    it("una persona con cuenta propia que invita da consentimiento: VERIFIED directo", async () => {
      const r = await links.inviteResponsible(X.userId, X.patientId, { email: "paula@test.local", relationship: "CHILD", perms: { canView: true, canEdit: false, canShare: false, canManage: false }, evidenceType: null });
      if (!r.ok) throw new Error(r.error);
      expect(await db.caregiverLink.findUniqueOrThrow({ where: { id: r.linkId } })).toMatchObject({ status: "VERIFIED", verificationMethod: "SUBJECT_CONSENT" });
      await links.acceptLink(PA.userId, r.linkId);
      expect(await access.canAccessPerson(PA.userId, X.patientId, "view")).toBe(true);
      expect(await access.canAccessPerson(PA.userId, X.patientId, "edit")).toBe(false);
      // El titular puede revocar a cualquiera de sus responsables.
      expect((await links.revokeLink(X.userId, r.linkId, null)).ok).toBe(true);
      expect(await access.canAccessPerson(PA.userId, X.patientId, "view")).toBe(false);
    });
    it("persona activa para terceros: sin cuenta, depende de un responsable activo", async () => {
      expect(await access.personIsActive(hijo)).toBe(true);
      expect(await access.personIsActive(M.patientId)).toBe(true);
    });
  });

  describe("instituciones y profesionales estructurados", async () => {
    const orgs = await import("@/server/catalog/organizations");
    const { ensureProfessionalForDoctor } = await import("@/server/catalog/professionals");
    const { upsertInstitution } = await import("@/server/medical/institutions");
    it("dar de alta una institución vincula lo que ya escribieron los pacientes, sin cambiar su texto", async () => {
      await db.$transaction((tx) => upsertInstitution(tx, M.patientId, "Laboratorio Ñandú"));
      const r = await orgs.createOrganization(ADMIN, { name: "LABORATORIO ÑANDÚ", type: "LABORATORY", city: "CABA", province: null, taxId: null, website: null });
      if (!r.ok) throw new Error(r.error);
      const inst = await db.institution.findFirstOrThrow({ where: { patientId: M.patientId, organizationId: r.id } });
      expect(inst).toMatchObject({ name: "Laboratorio Ñandú", type: "LABORATORY" });
      // Las nuevas también se vinculan solas.
      const n = await db.$transaction((tx) => upsertInstitution(tx, X.patientId, "laboratorio ñandu"));
      expect((await db.institution.findUniqueOrThrow({ where: { id: n!.id } })).organizationId).toBe(r.id);
    });
    it("con homónimos no se adivina", async () => {
      await orgs.createOrganization(ADMIN, { name: "Clínica Sol", type: "CLINIC", city: "Córdoba", province: null, taxId: null, website: null });
      await orgs.createOrganization(ADMIN, { name: "Clínica Sol", type: "CLINIC", city: "Rosario", province: null, taxId: null, website: null });
      expect(await orgs.matchOrganization(db, "clinica sol")).toBeNull();
    });
    it("la ficha del profesional refleja matrícula, jurisdicción y verificación", async () => {
      const d = await verifiedDoctor("pro@test.local", "MN-777");
      const id = await ensureProfessionalForDoctor(d.userId);
      expect(await db.healthcareProfessional.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({ licenseNumber: "MN-777", jurisdiction: "AR-NAC", verificationStatus: "VERIFIED_MANUAL", doctorUserId: d.userId });
      expect(await ensureProfessionalForDoctor(d.userId)).toBe(id); // idempotente
    });
  });

  describe("conectores simulados (idempotencia, versiones, procedencia)", async () => {
    const { ingestExternalBundle } = await import("@/server/connectors/ingest");
    const { mockLabConnector } = await import("@/server/connectors/mock-lab");
    const { getRecordProvenance } = await import("@/server/provenance/service");
    let recordId: string;
    it("importa con institución de origen, ID externo, versión y resultados PENDIENTES", async () => {
      const bundle = await mockLabConnector().fetch({ patientRef: "M1" });
      const [o] = await ingestExternalBundle(M.patientId, M.userId, bundle);
      expect(o!.status).toBe("created");
      recordId = o!.recordId;
      const ref = await db.externalReference.findFirstOrThrow({ where: { entityId: recordId } });
      expect(ref).toMatchObject({ connectorId: "mock-lab", externalId: "LAB-M1-0001", externalVersion: "1", patientId: M.patientId, sourceRecordId: recordId });
      const ms = await db.medicalMeasurement.findMany({ where: { recordId } });
      expect(ms).toHaveLength(3);
      expect(ms.every((m) => m.reviewStatus === "PENDING" && m.extractionMethod === "STRUCTURED_IMPORT" && m.source === "INSTITUTION")).toBe(true);
      expect(ms.map((m) => m.originalName)).toContain("Glucosa"); // nombre original conservado
      const rec = await db.medicalRecord.findUniqueOrThrow({ where: { id: recordId }, include: { institution: { include: { organization: true } } } });
      expect(rec.source).toBe("INSTITUTION");
      expect(rec.institution?.organization?.source).toBe("CONNECTOR");
    });
    it("importar lo mismo otra vez no duplica nada", async () => {
      const [o] = await ingestExternalBundle(M.patientId, M.userId, await mockLabConnector().fetch({ patientRef: "M1" }));
      expect(o).toMatchObject({ status: "unchanged", recordId });
      expect(await db.medicalRecord.count({ where: { patientId: M.patientId, source: "INSTITUTION" } })).toBe(1);
    });
    it("una versión nueva sin revisar reemplaza sólo lo pendiente", async () => {
      const [o] = await ingestExternalBundle(M.patientId, M.userId, await mockLabConnector({ version: "2" }).fetch({ patientRef: "M1" }));
      expect(o).toMatchObject({ status: "updated", recordId });
      expect((await db.medicalMeasurement.findFirstOrThrow({ where: { recordId, originalName: "Glucosa" } })).valueText).toBe("98");
    });
    it("si el paciente ya confirmó algo, la nueva versión es un registro nuevo y lo revisado se conserva", async () => {
      await db.medicalMeasurement.updateMany({ where: { recordId }, data: { reviewStatus: "CONFIRMED", confirmedById: M.userId, confirmedAt: new Date() } });
      const [o] = await ingestExternalBundle(M.patientId, M.userId, await mockLabConnector({ version: "3" }).fetch({ patientRef: "M1" }));
      expect(o!.status).toBe("new_version");
      expect(o!.recordId).not.toBe(recordId);
      expect(await db.medicalMeasurement.count({ where: { recordId, reviewStatus: "CONFIRMED" } })).toBe(3);
    });
    it("una referencia externa de otra persona no se puede reutilizar", async () => {
      await expect(ingestExternalBundle(X.patientId, X.userId, await mockLabConnector().fetch({ patientRef: "M1" }))).rejects.toThrow();
    });
    it("la procedencia responde quién, cuándo, de dónde, si se modificó y quién confirmó", async () => {
      const p = await getRecordProvenance(M.patientId, recordId);
      expect(p).toMatchObject({ source: "INSTITUTION" });
      expect(p!.external[0]).toMatchObject({ connectorId: "mock-lab", externalId: "LAB-M1-0001", version: "2" });
      expect(await db.externalReference.count({ where: { externalId: "LAB-M1-0001" } })).toBe(2); // v2 (revisada) y v3 (nueva)
      expect(p!.extraction).toMatchObject({ automatic: true, confirmed: 3, pending: 0 });
      expect(p!.extraction!.confirmedBy).toEqual(["Martín Prueba"]);
      expect(p!.institution?.catalog).toContain("Laboratorio Demo Central");
      // Otra persona: nada.
      expect(await getRecordProvenance(X.patientId, recordId)).toBeNull();
    });
  });

  describe("portabilidad: JSON, ZIP y FHIR experimental", async () => {
    const { buildPersonExport, buildPersonalDataExport } = await import("@/server/privacy/export");
    const { exportPackageEntries } = await import("@/server/portability/package");
    const { zipStream, safeZipPath } = await import("@/server/portability/zip");
    it("la exportación de una persona a cargo contiene SÓLO su información", async () => {
      await health.addHealthEntry(hijo, { userId: M.userId, source: "PATIENT" }, "allergy", { name: "Amoxicilina", severity: "MODERATE", reaction: null });
      await health.addHealthEntry(M.patientId, { userId: M.userId, source: "PATIENT" }, "allergy", { name: "Penicilina", severity: "SEVERE", reaction: null });
      const dump = JSON.stringify(await buildPersonExport(hijo));
      expect(dump).toContain("Amoxicilina");
      expect(dump).not.toContain("Penicilina");
      expect(dump).not.toMatch(/storageKey|passwordHash|tokenHash|paula@test\.local/);
    });
    it("la exportación de la cuenta trae su propia persona (v2) y nunca secretos", async () => {
      const data = await buildPersonalDataExport(M.userId);
      expect(data.format).toBe("vitalia-personal-data-export/v2");
      const dump = JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
      expect(dump).toContain("Penicilina");
      expect(dump).not.toContain("Amoxicilina");
      expect(dump).not.toMatch(/passwordHash|mfaSecretEnc|storageKey/);
    });
    it("el ZIP es válido e incluye originales, datos, metadatos, línea de tiempo, resumen y FHIR", async () => {
      const buf = await readStream(zipStream(exportPackageEntries(hijo)));
      const zip = inspectZip(buf);
      expect(zip.names).toEqual(expect.arrayContaining(["LEEME.txt", "datos/vitalia.json", "datos/metadatos.json", "datos/linea-de-tiempo.json", "resumen/resumen.pdf", "fhir/bundle.json"]));
      expect(zip.names.some((n) => n.startsWith("documentos/") && n.endsWith("control.pdf"))).toBe(true);
      const meta = JSON.parse(zip.read("datos/metadatos.json")) as { path: string; sha256: string }[];
      expect(meta[0]!.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(zip.read("datos/vitalia.json")).not.toContain("Penicilina");
    });
    it("el bundle FHIR conserva el nombre original y agrega LOINC sólo si el catálogo lo tiene", async () => {
      const buf = await readStream(zipStream(exportPackageEntries(M.patientId)));
      const bundle = JSON.parse(inspectZip(buf).read("fhir/bundle.json")) as { resourceType: string; type: string; entry: { resource: { resourceType: string; code?: { text: string; coding?: { system: string; code: string }[] } } }[] };
      expect(bundle).toMatchObject({ resourceType: "Bundle", type: "collection" });
      const types = new Set(bundle.entry.map((e) => e.resource.resourceType));
      for (const t of ["Patient", "AllergyIntolerance", "Observation", "DiagnosticReport", "Organization", "Provenance"]) expect(types.has(t)).toBe(true);
      const glucose = bundle.entry.find((e) => e.resource.resourceType === "Observation" && e.resource.code?.text === "Glucosa")!;
      expect(glucose.resource.code!.coding?.[0]).toMatchObject({ system: "http://loinc.org", code: "2345-7" });
    });
    it("las rutas dentro del ZIP no pueden escapar de la carpeta", () => {
      expect(safeZipPath("../../etc/passwd")).toBe("etc/passwd");
      expect(safeZipPath("/abs/..\\x:y.pdf")).toBe("abs/xy.pdf");
    });
  });

  describe("eliminación de cuenta por categorías", async () => {
    const del = await import("@/server/privacy/deletion");
    const reports = await import("@/server/medical/reports");
    const requests = await import("@/server/access/requests");
    const { generateLinkCode } = await import("@/server/access/codes");
    const { getDoctorAccess } = await import("@/server/access/policy");
    it("no se puede eliminar si sos el único responsable de una persona a cargo", async () => {
      const r = await del.requestAccountDeletion(M.userId, "Prueba1234");
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("Hijo Prueba");
    });
    it("exige la contraseña", async () => {
      expect(await del.requestAccountDeletion(X.userId, "Incorrecta1")).toMatchObject({ ok: false, field: "password" });
    });
    it("al pedirla se cortan los accesos de terceros; se puede cancelar", async () => {
      const d = await verifiedDoctor("del-doc@test.local", "MN-888");
      const { code } = await generateLinkCode(X.patientId);
      const req = await requests.createAccessRequest(d.userId, { code, message: null, requested: [] });
      if (!req.ok) throw new Error(req.error);
      const g = await requests.approveRequest(X.patientId, X.userId, req.data.requestId, { resources: [{ type: "RECORD_CATEGORY", key: "cardiologia" }], allowCreate: true, allowUpload: false, expiresAt: new Date(Date.now() + 86_400_000) });
      if (!g.ok) throw new Error(g.error);
      const acc = await getDoctorAccess(d.userId, X.patientId);
      const rep = await reports.createReport(acc!, { categorySlug: "cardiologia", title: "Informe firmado", content: "Ritmo sinusal normal." });
      if (!rep.ok) throw new Error(rep.error);
      await records.createRecord(X.patientId, { userId: X.userId, source: "PATIENT" }, { title: "Estudio propio", occurredOn: new Date("2026-01-01"), categorySlug: "laboratorio", specialty: null, institution: null, professionalName: null, description: null, tags: [] }, file("propio.pdf", PDF_BYTES));
      await health.addHealthEntry(X.patientId, { userId: X.userId, source: "PATIENT" }, "allergy", { name: "Látex", severity: "MILD", reaction: null });

      const r = await del.requestAccountDeletion(X.userId, "Prueba1234");
      expect(r.ok).toBe(true);
      expect(await getDoctorAccess(d.userId, X.patientId)).toBeNull();
      expect((await del.cancelAccountDeletion(X.userId)).ok).toBe(true);
      expect((await db.user.findUniqueOrThrow({ where: { id: X.userId } })).deletionScheduledFor).toBeNull();
      expect(await getDoctorAccess(d.userId, X.patientId)).toBeNull(); // lo cortado no se restaura solo
    });
    it("la purga elimina lo declarado, conserva informes firmados y auditoría, y anonimiza la cuenta", async () => {
      const auditBefore = await db.auditEvent.count({ where: { subjectPatientId: X.patientId } });
      expect((await del.requestAccountDeletion(X.userId, "Prueba1234")).ok).toBe(true);
      expect(await del.purgeAccount(X.userId)).toBeNull(); // todavía en período de gracia
      const later = new Date(Date.now() + 31 * 86_400_000);
      const rep = await del.purgeAccount(X.userId, later);
      expect(rep?.retainedReports).toBe(1);
      expect(await db.allergy.count({ where: { patientId: X.patientId } })).toBe(0);
      expect(await db.medicalRecord.count({ where: { patientId: X.patientId, report: null } })).toBe(0);
      expect(await db.medicalReport.count({ where: { patientId: X.patientId } })).toBe(1);
      const u = await db.user.findUniqueOrThrow({ where: { id: X.userId } });
      expect(u.status).toBe("DELETED");
      expect(u.email).not.toContain("extra@test.local");
      expect(await db.session.count({ where: { userId: X.userId } })).toBe(0);
      expect((await db.patientProfile.findUniqueOrThrow({ where: { id: X.patientId } })).deletedAt).not.toBeNull();
      expect(await db.auditEvent.count({ where: { subjectPatientId: X.patientId } })).toBeGreaterThanOrEqual(auditBefore);
      expect(await access.personIsActive(X.patientId)).toBe(false);
      expect(await access.resolvePersonAccess(X.userId, X.patientId)).toBeNull();
      // Idempotente.
      expect(await del.purgeAccount(X.userId, later)).toBeNull();
    });
  });
});
