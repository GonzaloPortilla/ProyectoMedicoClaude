import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { createRecord, listActiveCategories } from "@/server/medical/records";
import { MAX_FILE_BYTES } from "@/server/files/validation";
import { analyzeMetadata, findDates } from "@/server/documents/analysis/metadata";
import { findDuplicateFile } from "@/server/documents/duplicates";
import { enqueueDocumentProcessing } from "@/server/jobs/queue";
import { notify } from "@/server/notifications/notify";
import { parseDateOnly } from "@/lib/text";

/**
 * IMPORTACIÓN MASIVA: hasta 50 archivos por vez.
 *
 * - Cada archivo se sube, valida y guarda POR SEPARADO (una llamada por archivo): un error
 *   sólo marca ese archivo y el resto sigue.
 * - El análisis (OCR + extracción) va a la cola de trabajos: la subida no espera.
 * - El estado de la importación se calcula a partir del estado de cada archivo.
 */
export const MAX_BATCH_FILES = 50;

export type UploadedImportFile = { name: string; size: number; bytes: Uint8Array };
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function createImportBatch(
  patientId: string,
  userId: string,
  files: { name: string; size: number }[],
  allowDuplicates: boolean,
  ctx: AuditContext = {},
): Promise<Result<{ batchId: string; items: { id: string; position: number }[] }>> {
  if (files.length === 0) return { ok: false, error: "Elegí al menos un archivo." };
  if (files.length > MAX_BATCH_FILES) return { ok: false, error: `Podés importar hasta ${MAX_BATCH_FILES} archivos por vez.` };
  const batch = await db.importBatch.create({
    data: {
      patientId,
      userId,
      totalFiles: files.length,
      allowDuplicates,
      items: { create: files.map((f, position) => ({ patientId, position, originalName: f.name.slice(0, 200) || "archivo", sizeBytes: Math.max(0, Math.min(f.size, 2 ** 31 - 1)) })) },
    },
    select: { id: true, items: { select: { id: true, position: true }, orderBy: { position: "asc" } } },
  });
  await audit({ action: "IMPORT_STARTED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, metadata: { count: files.length } }, ctx);
  return { ok: true, batchId: batch.id, items: batch.items };
}

export type ItemOutcome = { status: "UPLOADED" | "REJECTED" | "DUPLICATE"; error?: string; recordId?: string };

/** Sube UN archivo de la importación. Nunca lanza por un archivo inválido: lo marca y sigue. */
export async function uploadImportItem(
  patientId: string,
  userId: string,
  batchId: string,
  position: number,
  upload: UploadedImportFile | null,
  ctx: AuditContext = {},
): Promise<ItemOutcome | null> {
  // El archivo tiene que ser de una importación de ESTE paciente y estar pendiente.
  const item = await db.importItem.findFirst({ where: { batchId, position, patientId, status: "PENDING", batch: { uploadedAt: null } }, select: { id: true, batch: { select: { allowDuplicates: true } } } });
  if (!item) return null;
  const reject = async (error: string): Promise<ItemOutcome> => {
    await db.importItem.update({ where: { id: item.id }, data: { status: "REJECTED", errorMessage: error } });
    return { status: "REJECTED", error };
  };
  try {
    if (!upload || upload.size === 0) return reject("El archivo está vacío.");
    if (upload.size > MAX_FILE_BYTES) return reject("Supera el máximo de 15 MB.");
    if (!item.batch.allowDuplicates) {
      const dup = await findDuplicateFile(patientId, createHash("sha256").update(upload.bytes).digest("hex"));
      if (dup) {
        await db.importItem.update({ where: { id: item.id }, data: { status: "DUPLICATE", duplicateOfRecordId: dup.recordId, errorMessage: `Ya estaba cargado («${dup.title}»).` } });
        return { status: "DUPLICATE", error: `Ya estaba cargado («${dup.title}»).` };
      }
    }
    const categories = await listActiveCategories();
    const guess = analyzeMetadata({ text: "", filename: upload.name, categories: categories.map((c) => c.slug), labResultCount: 0 });
    const today = new Date().toISOString().slice(0, 10);
    const occurredOn = parseDateOnly(findDates(upload.name.replace(/_/g, "-"))[0] ?? today)!;
    const result = await createRecord(
      patientId,
      { userId, source: "PATIENT" },
      { title: guess.title?.value ?? null, occurredOn, categorySlug: guess.categorySlug?.value ?? "otros", specialty: null, institution: null, professionalName: null, description: null, tags: [] },
      upload,
      ctx,
      { analyze: true, metadataReviewed: false },
    );
    if (!result.ok) return reject(result.error);
    await db.importItem.update({ where: { id: item.id }, data: { status: "UPLOADED", recordId: result.data.recordId } });
    if (result.data.fileId) await enqueueDocumentProcessing(result.data.fileId, patientId);
    return { status: "UPLOADED", recordId: result.data.recordId };
  } catch (error) {
    console.error("[imports] Error guardando un archivo", error instanceof Error ? error.message : "error");
    return reject("No se pudo guardar el archivo.");
  }
}

/** El navegador terminó de enviar: lo que no llegó queda como error. */
export async function finishImportUpload(patientId: string, batchId: string): Promise<boolean> {
  const batch = await db.importBatch.findFirst({ where: { id: batchId, patientId }, select: { id: true, userId: true, uploadedAt: true } });
  if (!batch) return false;
  if (!batch.uploadedAt) {
    await db.importItem.updateMany({ where: { batchId, status: "PENDING" }, data: { status: "REJECTED", errorMessage: "No se recibió el archivo." } });
    await db.importBatch.update({ where: { id: batchId }, data: { uploadedAt: new Date() } });
  }
  await notifyIfImportFinished(batchId);
  return true;
}

export type ItemState = "pending" | "processing" | "review" | "confirmed" | "failed" | "rejected" | "duplicate";

function itemState(i: { status: string; record: { extractions: { status: string }[] } | null }): ItemState {
  if (i.status === "PENDING") return "pending";
  if (i.status === "REJECTED") return "rejected";
  if (i.status === "DUPLICATE") return "duplicate";
  const ex = i.record?.extractions[0]?.status;
  if (!i.record) return "failed"; // el estudio se eliminó después
  if (!ex || ex === "CONFIRMED") return "confirmed";
  if (ex === "READY_FOR_REVIEW") return "review";
  if (ex === "FAILED") return "failed";
  return "processing";
}

const itemSelect = {
  id: true,
  position: true,
  originalName: true,
  sizeBytes: true,
  status: true,
  errorMessage: true,
  recordId: true,
  duplicateOfRecordId: true,
  record: { select: { title: true, extractions: { select: { status: true, errorCode: true }, take: 1 } } },
} as const;

export type ImportSummary = {
  total: number;
  done: number;
  inProgress: number;
  processed: number;
  confirmed: number;
  needsReview: number;
  failed: number;
  duplicates: number;
  finished: boolean;
};

function summarize(uploadedAt: Date | null, items: { status: string; record: { extractions: { status: string }[] } | null }[]): ImportSummary {
  const states = items.map(itemState);
  const count = (s: ItemState) => states.filter((x) => x === s).length;
  const inProgress = count("pending") + count("processing");
  const s = {
    total: items.length,
    inProgress,
    done: items.length - inProgress,
    confirmed: count("confirmed"),
    needsReview: count("review"),
    failed: count("failed") + count("rejected"),
    duplicates: count("duplicate"),
    processed: count("confirmed") + count("review"),
    finished: !!uploadedAt && inProgress === 0,
  };
  return s;
}

export async function importBatchSummary(batchId: string): Promise<ImportSummary | null> {
  const b = await db.importBatch.findUnique({ where: { id: batchId }, select: { uploadedAt: true, items: { select: itemSelect } } });
  return b ? summarize(b.uploadedAt, b.items) : null;
}

/** Un único aviso por importación cuando todo terminó (no uno por archivo). */
export async function notifyIfImportFinished(batchId: string) {
  const b = await db.importBatch.findUnique({ where: { id: batchId }, select: { userId: true, uploadedAt: true, items: { select: itemSelect } } });
  if (!b) return;
  const s = summarize(b.uploadedAt, b.items);
  if (!s.finished) return;
  const parts = [`${s.processed} procesado${s.processed === 1 ? "" : "s"}`];
  if (s.needsReview) parts.push(`${s.needsReview} para revisar`);
  if (s.failed) parts.push(`${s.failed} con error`);
  if (s.duplicates) parts.push(`${s.duplicates} ya cargado${s.duplicates === 1 ? "" : "s"}`);
  await notify(b.userId, "processing", { type: "IMPORT_FINISHED", title: `Terminó tu importación de ${s.total} documento${s.total === 1 ? "" : "s"}.`, body: parts.join(" · "), href: `/patient/imports/${batchId}`, dedupeKey: `import:${batchId}` });
}

export async function listImportBatches(patientId: string, take = 30) {
  const batches = await db.importBatch.findMany({ where: { patientId }, orderBy: { createdAt: "desc" }, take, select: { id: true, createdAt: true, uploadedAt: true, items: { select: itemSelect } } });
  return batches.map((b) => ({ id: b.id, createdAt: b.createdAt, summary: summarize(b.uploadedAt, b.items) }));
}

export async function getImportBatch(patientId: string, batchId: string) {
  const b = await db.importBatch.findFirst({ where: { id: batchId, patientId }, select: { id: true, createdAt: true, uploadedAt: true, items: { select: itemSelect, orderBy: { position: "asc" } } } });
  if (!b) return null;
  return {
    id: b.id,
    createdAt: b.createdAt,
    uploadedAt: b.uploadedAt,
    summary: summarize(b.uploadedAt, b.items),
    items: b.items.map((i) => ({ id: i.id, position: i.position, name: i.originalName, size: i.sizeBytes, state: itemState(i), error: i.errorMessage ?? (i.record?.extractions[0]?.status === "FAILED" ? "No se pudo leer el contenido (el archivo se guardó igual)." : null), recordId: i.recordId, recordTitle: i.record?.title ?? null, duplicateOfRecordId: i.duplicateOfRecordId })),
  };
}
