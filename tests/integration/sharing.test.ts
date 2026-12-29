/**
 * FASE 8 — Compartir con profesionales externos (enlace temporal + PIN) y QR de emergencia.
 *
 * Casos pedidos: token inválido, vencido y revocado; PIN incorrecto y fuerza bruta; categoría y
 * documento no compartidos; acceso después de revocar; datos de otro paciente; QR antiguo tras
 * regenerarlo. Se ejercitan los mismos servicios que usan las páginas /s/… y /e/… y la ruta
 * de archivos del invitado.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRUNCATE_ALL } from "../helpers/fixtures";
import { verifiedPatient } from "../helpers/users";
import { makePdf } from "../../prisma/demo-documents";
import type { ResourceRef } from "@/features/access/resources";
import type { ShareDuration, ShareInput } from "@/server/sharing/links";

const hasDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasDb)("acceso temporal para profesionales externos y QR de emergencia (Fase 8)", async () => {
  const { db } = await import("@/server/db");
  const records = await import("@/server/medical/records");
  const links = await import("@/server/sharing/links");
  const guest = await import("@/server/sharing/guest");
  const emergency = await import("@/server/sharing/emergency");
  const { hashToken, newToken, isWeakPin } = await import("@/server/sharing/tokens");

  type Patient = { userId: string; patientId: string };
  let A: Patient, B: Patient;
  const rec: Record<string, { recordId: string; fileId: string | null }> = {};
  const LAB: ResourceRef = { type: "RECORD_CATEGORY", key: "laboratorio" };
  const MEDS: ResourceRef = { type: "HEALTH_SECTION", key: "MEDICATIONS" };
  const noCookies = () => undefined;

  async function addRecord(p: Patient, slug: string, title: string, withFile = true) {
    const pdf = makePdf(title, "Fecha: 01/10/2026", [["Glucemia", "90 mg/dL", "70 - 100"]], "Demo");
    const r = await records.createRecord(
      p.patientId,
      { userId: p.userId, source: "PATIENT" },
      { title, occurredOn: new Date("2026-10-01T00:00:00Z"), categorySlug: slug, specialty: null, institution: null, professionalName: null, description: null, tags: [] },
      withFile ? { name: `${slug}.pdf`, size: pdf.length, bytes: new Uint8Array(pdf) } : null,
    );
    if (!r.ok) throw new Error(r.error);
    return { recordId: r.data.recordId, fileId: r.data.fileId };
  }

  async function share(p: Patient, resources: ResourceRef[], pin: ShareInput["pin"] = { mode: "none" }, duration: ShareDuration = "2h") {
    const r = await links.createShareLink(p.patientId, p.userId, { resources, duration, customUntil: null, label: null, pin });
    if (!r.ok) throw new Error(r.error);
    return r;
  }

  /** Parámetros firmados como los que arma la página del invitado. */
  function fileParams(token: string, linkId: string, fileId: string) {
    const url = new URL(guest.signedShareFileUrl(token, linkId, fileId), "http://localhost");
    return { exp: url.searchParams.get("exp"), sig: url.searchParams.get("sig"), download: url.searchParams.get("download") };
  }

  beforeAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
    A = await verifiedPatient("share-a@test.local", "Prueba1234", { firstName: "Martín", lastName: "Demo" });
    B = await verifiedPatient("share-b@test.local");
    rec.lab = await addRecord(A, "laboratorio", "Análisis de sangre completo");
    rec.cardio = await addRecord(A, "cardiologia", "Electrocardiograma");
    rec.mental = await addRecord(A, "salud-mental", "Consulta psicológica", false);
    rec.bLab = await addRecord(B, "laboratorio", "Laboratorio de B");
    await db.medication.create({ data: { patientId: A.patientId, name: "Atorvastatina", dosage: "20 mg" } });
    await db.allergy.create({ data: { patientId: A.patientId, name: "Penicilina", severity: "SEVERE" } });
  });

  afterAll(async () => {
    await db.$executeRawUnsafe(TRUNCATE_ALL);
  });

  describe("creación del acceso", () => {
    it("token aleatorio de 256 bits; en la base sólo su hash y una copia cifrada", async () => {
      const r = await share(A, [LAB, MEDS]);
      expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(r.url).toMatch(new RegExp(`/s/${r.token}$`));
      const row = await db.shareLink.findUniqueOrThrow({ where: { id: r.id } });
      expect(row.tokenHash).toBe(hashToken(r.token));
      expect(JSON.stringify(row)).not.toContain(r.token);
      expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(119 * 60_000);
    });

    it("valida recursos, duración personalizada y PIN", async () => {
      const base = { duration: "1h" as const, customUntil: null, label: null, pin: { mode: "none" as const } };
      expect(await links.createShareLink(A.patientId, A.userId, { ...base, resources: [] })).toMatchObject({ ok: false, field: "resources" });
      expect(await links.createShareLink(A.patientId, A.userId, { ...base, resources: [{ type: "RECORD_CATEGORY", key: "inventada" }] })).toMatchObject({ ok: false, field: "resources" });
      expect(await links.createShareLink(A.patientId, A.userId, { ...base, resources: [LAB], duration: "custom", customUntil: new Date(Date.now() + 40 * 86_400_000) })).toMatchObject({ ok: false, field: "customUntil" });
      expect(await links.createShareLink(A.patientId, A.userId, { ...base, resources: [LAB], pin: { mode: "custom", value: "123456" } })).toMatchObject({ ok: false, field: "pin" });
      expect(await links.createShareLink(A.patientId, A.userId, { ...base, resources: [LAB], pin: { mode: "custom", value: "12" } })).toMatchObject({ ok: false, field: "pin" });
      const gen = await share(A, [LAB], { mode: "generate" });
      expect(gen.pin).toMatch(/^\d{6}$/);
      expect(isWeakPin(gen.pin!)).toBe(false);
      const custom = await links.createShareLink(A.patientId, A.userId, { ...base, resources: [LAB], duration: "custom", customUntil: new Date(Date.now() + 3 * 3600_000) });
      expect(custom.ok).toBe(true);
    });
  });

  describe("tokens inválidos, vencidos y revocados", () => {
    it("token inválido o inexistente", async () => {
      expect(await links.resolveShareToken("abc")).toEqual({ status: "invalid" });
      expect(await links.resolveShareToken("../../etc/passwd")).toEqual({ status: "invalid" });
      expect(await links.resolveShareToken(newToken())).toEqual({ status: "invalid" });
      expect((await guest.authorizeShareFile(newToken(), rec.lab.fileId!, {}, noCookies)).status).toBe(404);
    });

    it("token vencido: ni la página ni los archivos", async () => {
      const r = await share(A, [LAB]);
      const params = fileParams(r.token, r.id, rec.lab.fileId!);
      expect((await guest.authorizeShareFile(r.token, rec.lab.fileId!, params, noCookies)).status).toBe(200);
      await db.shareLink.update({ where: { id: r.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await links.resolveShareToken(r.token)).toEqual({ status: "expired" });
      expect((await guest.authorizeShareFile(r.token, rec.lab.fileId!, params, noCookies)).status).toBe(410);
    });

    it("token revocado: el enlace y los enlaces de archivo ya firmados dejan de funcionar al instante", async () => {
      const r = await share(A, [LAB]);
      const params = fileParams(r.token, r.id, rec.lab.fileId!);
      expect((await guest.authorizeShareFile(r.token, rec.lab.fileId!, params, noCookies)).status).toBe(200);
      expect(await links.revokeShareLink(A.patientId, A.userId, r.id)).toBe(true);
      expect(await links.resolveShareToken(r.token)).toEqual({ status: "revoked" });
      expect((await guest.authorizeShareFile(r.token, rec.lab.fileId!, params, noCookies)).status).toBe(410);
      expect(await links.revokeShareLink(A.patientId, A.userId, r.id)).toBe(false); // ya revocado
    });

    it("un enlace firmado no sirve con otro token ni vencido ni manipulado", async () => {
      const r1 = await share(A, [LAB]);
      const r2 = await share(A, [LAB]);
      const p1 = fileParams(r1.token, r1.id, rec.lab.fileId!);
      expect((await guest.authorizeShareFile(r2.token, rec.lab.fileId!, p1, noCookies)).status).toBe(403);
      expect((await guest.authorizeShareFile(r1.token, rec.lab.fileId!, { ...p1, sig: "x".repeat(43) }, noCookies)).status).toBe(403);
      expect((await guest.authorizeShareFile(r1.token, rec.lab.fileId!, { ...p1, download: "1" }, noCookies)).status).toBe(403);
      expect((await guest.authorizeShareFile(r1.token, rec.lab.fileId!, p1, noCookies, {}, new Date(Date.now() + 11 * 60_000))).status).toBe(403);
    });
  });

  describe("PIN", () => {
    it("PIN incorrecto y correcto; sin sesión de invitado no hay archivos", async () => {
      const r = await share(A, [LAB], { mode: "custom", value: "482917" });
      const state = await links.resolveShareToken(r.token);
      expect(state).toMatchObject({ status: "ok", needsPin: true });
      expect(await links.verifySharePin(r.token, "000001")).toBe("wrong");
      expect(await links.verifySharePin(r.token, "abc")).toBe("wrong");
      // Sin PIN verificado, el archivo pide autenticación.
      const params = fileParams(r.token, r.id, rec.lab.fileId!);
      expect((await guest.authorizeShareFile(r.token, rec.lab.fileId!, params, noCookies)).status).toBe(401);
      expect(await links.verifySharePin(r.token, "482917")).toBe("ok");
      const s = links.signGuestSession(r.id, r.expiresAt);
      const cookies = (name: string) => (name === links.guestCookieName(r.id) ? s.value : undefined);
      expect((await guest.authorizeShareFile(r.token, rec.lab.fileId!, params, cookies)).status).toBe(200);
    });

    it("la sesión del invitado no se puede falsificar ni reutilizar en otro enlace", async () => {
      const r1 = await share(A, [LAB], { mode: "generate" });
      const r2 = await share(A, [LAB], { mode: "generate" });
      const s1 = links.signGuestSession(r1.id, r1.expiresAt);
      expect(links.verifyGuestSession(r1.id, s1.value)).toBe(true);
      expect(links.verifyGuestSession(r2.id, s1.value)).toBe(false);
      const [exp] = s1.value.split(".");
      expect(links.verifyGuestSession(r1.id, `${Number(exp) + 3600_000}.${s1.value.split(".")[1]}`)).toBe(false);
      expect(links.verifyGuestSession(r1.id, s1.value, new Date(Date.now() + 3 * 3600_000))).toBe(false);
      expect(links.verifyGuestSession(r1.id, undefined)).toBe(false);
    });

    it("fuerza bruta: 5 errores bloquean (incluso con el PIN correcto) y 10 revocan el enlace", async () => {
      const r = await share(A, [LAB], { mode: "custom", value: "730519" });
      for (let i = 0; i < 4; i++) expect(await links.verifySharePin(r.token, `11112${i}`)).toBe("wrong");
      expect(await links.verifySharePin(r.token, "111129")).toBe("locked");
      expect(await links.verifySharePin(r.token, "730519")).toBe("locked"); // bloqueado aunque sea correcto
      const later = new Date(Date.now() + links.PIN_LOCK_MS + 60_000);
      for (let i = 0; i < 4; i++) expect(await links.verifySharePin(r.token, `22223${i}`, {}, later)).toBe("wrong");
      expect(await links.verifySharePin(r.token, "222239", {}, later)).toBe("revoked");
      expect(await links.resolveShareToken(r.token)).toEqual({ status: "revoked" });
      expect(await links.verifySharePin(r.token, "730519", {}, later)).toBe("revoked");
      const row = await db.shareLink.findUniqueOrThrow({ where: { id: r.id } });
      expect(row).toMatchObject({ revokedReason: "pin_attempts", pinTotalFails: 10 });
      const events = await db.auditEvent.findMany({ where: { subjectPatientId: A.patientId, metadata: { path: ["linkId"], equals: r.id } }, select: { action: true } });
      const actions = events.map((e) => e.action);
      expect(actions.filter((a) => a === "SHARE_LINK_PIN_FAILED")).toHaveLength(10);
      expect(actions).toContain("SHARE_LINK_LOCKED");
      expect(actions).toContain("SHARE_LINK_REVOKED");
    });

    it("un PIN acertado reinicia el contador de errores consecutivos", async () => {
      const r = await share(A, [LAB], { mode: "custom", value: "590284" });
      for (let i = 0; i < 4; i++) await links.verifySharePin(r.token, `33334${i}`);
      expect(await links.verifySharePin(r.token, "590284")).toBe("ok");
      expect(await links.verifySharePin(r.token, "333349")).toBe("wrong"); // no bloquea: el contador volvió a 0
    });
  });

  describe("sólo lo compartido", () => {
    it("categoría no compartida: ni en el historial ni en el detalle", async () => {
      const r = await share(A, [LAB, MEDS]);
      const s = await links.resolveShareToken(r.token);
      if (s.status !== "ok") throw new Error("setup");
      const { overview, timeline } = await guest.getGuestOverview(s.access, r.token);
      expect(timeline.map((t) => t.title)).toEqual(["Análisis de sangre completo"]);
      expect(timeline.every((t) => t.href?.startsWith(`/s/${r.token}/r/`))).toBe(true);
      expect(overview.medications?.map((m) => m.name)).toEqual(["Atorvastatina"]);
      expect(overview.allergies).toBeNull(); // no compartidas
      expect(overview.general).toBeNull();
      expect(await guest.getGuestRecord(s.access, rec.lab.recordId)).not.toBeNull();
      expect(await guest.getGuestRecord(s.access, rec.cardio.recordId)).toBeNull();
      expect(await guest.getGuestRecord(s.access, rec.mental.recordId)).toBeNull();
    });

    it("documento no compartido: 404 aunque se firme correctamente", async () => {
      const r = await share(A, [LAB]);
      expect((await guest.authorizeShareFile(r.token, rec.cardio.fileId!, fileParams(r.token, r.id, rec.cardio.fileId!), noCookies)).status).toBe(404);
      expect((await guest.authorizeShareFile(r.token, "no-existe", fileParams(r.token, r.id, "no-existe"), noCookies)).status).toBe(404);
    });

    it("datos de otro paciente: ni registros ni archivos ni gestión del enlace", async () => {
      const r = await share(A, [LAB]);
      const s = await links.resolveShareToken(r.token);
      if (s.status !== "ok") throw new Error("setup");
      expect(await guest.getGuestRecord(s.access, rec.bLab.recordId)).toBeNull();
      expect((await guest.authorizeShareFile(r.token, rec.bLab.fileId!, fileParams(r.token, r.id, rec.bLab.fileId!), noCookies)).status).toBe(404);
      expect(await links.getShareLink(B.patientId, r.id)).toBeNull();
      expect(await links.revokeShareLink(B.patientId, B.userId, r.id)).toBe(false);
      expect((await links.listShareLinks(B.patientId)).length).toBe(0);
      expect(await links.listShareActivity(B.patientId, r.id)).toEqual([]);
      expect(await links.resolveShareToken(r.token)).toMatchObject({ status: "ok" }); // sigue vigente
    });
  });

  describe("auditoría visible para el paciente", () => {
    it("apertura, vista de un estudio y documento abierto", async () => {
      const r = await share(A, [LAB]);
      const s = await links.resolveShareToken(r.token);
      if (s.status !== "ok") throw new Error("setup");
      await links.recordShareOpened(r.id, A.patientId);
      await links.recordShareOpened(r.id, A.patientId); // dentro de 30 min: no duplica
      await guest.auditGuestRecordView(s.access, rec.lab.recordId, "laboratorio");
      await guest.authorizeShareFile(r.token, rec.lab.fileId!, fileParams(r.token, r.id, rec.lab.fileId!), noCookies);
      const texts = (await links.listShareActivity(A.patientId, r.id)).map((a) => a.text);
      expect(texts).toEqual(["Se abrió el documento de «Análisis de sangre completo»", "Se visualizó «Análisis de sangre completo»", "Se abrió el acceso temporal", "Creaste el acceso temporal"]);
      const ev = await db.auditEvent.findFirstOrThrow({ where: { action: "RECORD_VIEWED", resourceId: rec.lab.recordId, actorType: "GUEST" } });
      expect(ev.actorUserId).toBeNull();
    });

    it("el listado muestra el enlace sólo mientras está vigente", async () => {
      const r = await share(A, [LAB]);
      expect((await links.getShareLink(A.patientId, r.id))?.url).toBe(r.url);
      await links.revokeShareLink(A.patientId, A.userId, r.id);
      expect((await links.getShareLink(A.patientId, r.id))?.url).toBeNull();
    });
  });

  describe("QR de emergencia", () => {
    it("desactivado por defecto: ningún token funciona", async () => {
      expect((await emergency.getEmergencyQr(A.patientId)).enabled).toBe(false);
      expect(await emergency.resolveEmergencyToken(newToken())).toBeNull();
    });

    it("QR antiguo después de regenerar o desactivar: deja de funcionar", async () => {
      await emergency.changeEmergencyQr(A.patientId, A.userId, "enable");
      const t1 = (await emergency.getEmergencyQr(A.patientId)).url!.split("/e/")[1]!;
      expect(await emergency.resolveEmergencyToken(t1)).not.toBeNull();
      await emergency.changeEmergencyQr(A.patientId, A.userId, "regenerate");
      const t2 = (await emergency.getEmergencyQr(A.patientId)).url!.split("/e/")[1]!;
      expect(t2).not.toBe(t1);
      expect(await emergency.resolveEmergencyToken(t1)).toBeNull();
      expect(await emergency.resolveEmergencyToken(t2)).not.toBeNull();
      await emergency.changeEmergencyQr(A.patientId, A.userId, "disable");
      expect(await emergency.resolveEmergencyToken(t2)).toBeNull();
      await emergency.changeEmergencyQr(A.patientId, A.userId, "enable");
      const t3 = (await emergency.getEmergencyQr(A.patientId)).url!.split("/e/")[1]!;
      expect([t1, t2]).not.toContain(t3);
    });

    it("muestra sólo lo elegido y nunca estudios, historial ni documentos", async () => {
      const t = (await emergency.getEmergencyQr(A.patientId)).url!.split("/e/")[1]!;
      const data = (await emergency.resolveEmergencyToken(t))!;
      expect(Object.keys(data).sort()).toEqual(["allergies", "bloodType", "conditions", "contacts", "identity", "medications", "notes"]);
      expect(JSON.stringify(data)).not.toMatch(/Análisis|Electrocardiograma|psicol|storage|recordId|fileId/);
      expect(data.identity?.name).toBe("Martín Demo");
      await db.emergencyProfile.update({ where: { patientId: A.patientId }, data: { showAllergies: false, showIdentity: false, showMedications: false } });
      const limited = (await emergency.resolveEmergencyToken(t))!;
      expect(limited).toMatchObject({ allergies: null, identity: null, medications: null });
      expect(JSON.stringify(limited)).not.toMatch(/Penicilina|Atorvastatina|Martín/);
    });

    it("el QR de un paciente nunca muestra datos de otro y regenerar no afecta a otros", async () => {
      await emergency.changeEmergencyQr(B.patientId, B.userId, "enable");
      const tb = (await emergency.getEmergencyQr(B.patientId)).url!.split("/e/")[1]!;
      const ta = (await emergency.getEmergencyQr(A.patientId)).url!.split("/e/")[1]!;
      await emergency.changeEmergencyQr(B.patientId, B.userId, "regenerate");
      expect(await emergency.resolveEmergencyToken(ta)).not.toBeNull();
      expect(await emergency.resolveEmergencyToken(tb)).toBeNull();
      expect(await emergency.changeEmergencyQr(B.patientId, B.userId, "disable")).toBe(true);
    });

    it("cada apertura queda auditada para el paciente", async () => {
      const t = (await emergency.getEmergencyQr(A.patientId)).url!.split("/e/")[1]!;
      const before = await db.auditEvent.count({ where: { action: "EMERGENCY_PROFILE_VIEWED", subjectPatientId: A.patientId } });
      await emergency.resolveEmergencyToken(t);
      expect(await db.auditEvent.count({ where: { action: "EMERGENCY_PROFILE_VIEWED", subjectPatientId: A.patientId } })).toBe(before + 1);
    });
  });
});
