import "server-only";
import { db } from "@/server/db";
import { getStorage } from "@/server/storage";
import { getTimeline } from "@/server/medical/timeline";
import { buildConsultationSummary, SUMMARY_SECTIONS } from "@/server/assistant/summary";
import { summaryToPdf } from "@/server/assistant/summary-pdf";
import { buildPersonExport } from "@/server/privacy/export";
import { toFhirBundle } from "@/server/portability/fhir";
import type { ZipEntry } from "@/server/portability/zip";

/**
 * PAQUETE "Descargar mi información" (ZIP) — Fase 10.
 *
 *   LEEME.txt                    qué hay en cada carpeta y cómo verificar los archivos
 *   datos/vitalia.json           TODA la información estructurada (formato abierto)
 *   datos/metadatos.json         índice de documentos: ruta, registro, tipo, tamaño, SHA-256
 *   datos/linea-de-tiempo.json   historial cronológico
 *   resumen/resumen.pdf          resumen legible de la historia
 *   informes/*.txt               informes profesionales firmados, con todas sus versiones
 *   documentos/<fecha> <título>/ archivos ORIGINALES tal como se subieron
 *   fhir/bundle.json             EXPERIMENTAL: FHIR R4 (no validado)
 *
 * Se genera bajo demanda y por streaming: nada queda guardado en el servidor.
 */

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const day = (d: Date) => d.toISOString().slice(0, 10);
const slug = (s: string) => s.replace(/[\\/]/g, "-").replace(/\s+/g, " ").trim().slice(0, 60) || "registro";

export async function* exportPackageEntries(patientId: string, now: Date = new Date()): AsyncGenerator<ZipEntry> {
  const exported = await buildPersonExport(patientId);
  if (!exported) return;
  const { person } = exported;
  const files = await db.medicalFile.findMany({ where: { patientId }, select: { id: true, storageKey: true, recordId: true } });
  const keyOf = new Map(files.map((f) => [f.id, f.storageKey]));
  const pathOf = new Map<string, string>();
  for (const r of person.records) for (const f of r.files) pathOf.set(f.id, `documentos/${day(r.occurredOn)} ${slug(r.title)}/${f.originalName}`);

  const name = `${person.firstName} ${person.lastName}`.trim();
  yield {
    name: "LEEME.txt",
    data: [
      `Información de salud de ${name} — exportada desde Vitalia el ${day(now)}.`,
      "",
      "Tus datos son tuyos. Este paquete contiene toda la información guardada, en formatos abiertos,",
      "para que puedas conservarla, llevarla a otro sistema o entregarla a un profesional.",
      "",
      "datos/vitalia.json           Información estructurada completa (JSON).",
      "datos/metadatos.json         Índice de documentos con su huella SHA-256 para verificar que no cambiaron.",
      "datos/linea-de-tiempo.json   Historial cronológico.",
      "resumen/resumen.pdf          Resumen legible.",
      "informes/                    Informes de profesionales con todas sus versiones (lo firmado no se modifica).",
      "documentos/                  Archivos originales.",
      "fhir/bundle.json             EXPERIMENTAL: estándar HL7 FHIR R4, sin validar. No usar para intercambio clínico.",
      "",
      "Lo que declaraste vos, lo que cargó un profesional y lo que se extrajo de un documento",
      "figura identificado en el campo \"source\" de cada dato.",
    ].join("\n"),
    date: now,
  };
  yield { name: "datos/vitalia.json", data: json({ exportedAt: now.toISOString(), format: "vitalia-person-export/v2", person, activity: exported.activity }), date: now };
  yield {
    name: "datos/metadatos.json",
    data: json(person.records.flatMap((r) => r.files.map((f) => ({ path: pathOf.get(f.id), record: r.title, occurredOn: day(r.occurredOn), category: r.category.name, source: r.source, mimeType: f.mimeType, sizeBytes: f.sizeBytes, sha256: f.sha256, uploadedAt: f.createdAt })))),
    date: now,
  };
  const timeline = await getTimeline(patientId, {});
  yield { name: "datos/linea-de-tiempo.json", data: json(timeline.map(({ href: _h, firstFileId: _f, key: _k, ...t }) => (void _h, void _f, void _k, t))), date: now };

  const summary = await buildConsultationSummary(patientId, { specialty: "general", period: "all", include: SUMMARY_SECTIONS.map((s) => s.key) }, now);
  yield { name: "resumen/resumen.pdf", data: summaryToPdf(summary), date: now };

  for (const r of person.records) {
    if (!r.report) continue;
    const text = [
      `${r.title}`,
      `${r.report.authorName} · ${r.report.specialty} · Matrícula ${r.report.licenseNumber} (${r.report.licenseJurisdiction})`,
      "",
      ...r.report.versions.flatMap((v) => [`── Versión ${v.version} · ${v.createdAt.toISOString()}${v.changeReason ? ` · Motivo de corrección: ${v.changeReason}` : ""}`, v.title, "", v.content, ""]),
    ].join("\n");
    yield { name: `informes/${day(r.occurredOn)} ${slug(r.title)}.txt`, data: text, date: r.createdAt };
  }

  const storage = getStorage();
  for (const r of person.records)
    for (const f of r.files) {
      const key = keyOf.get(f.id);
      if (!key) continue;
      const bytes = await storage.get(key).catch(() => null);
      yield bytes ? { name: pathOf.get(f.id)!, data: bytes, date: f.createdAt } : { name: `${pathOf.get(f.id)!}.NO-DISPONIBLE.txt`, data: "No pudimos leer este archivo del almacenamiento. Contactá a soporte.", date: now };
    }

  yield { name: "fhir/bundle.json", data: json(toFhirBundle(person, patientId, now, (id) => pathOf.get(id) ?? id)), date: now };
}
