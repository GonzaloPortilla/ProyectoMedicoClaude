"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizePatient } from "@/server/patient/context";
import { requestContext } from "@/server/audit/request";
import { createImportBatch, finishImportUpload, MAX_BATCH_FILES, uploadImportItem, type ItemOutcome } from "@/server/imports/service";
import { MAX_FILE_BYTES } from "@/server/files/validation";
import { importBatchSummary, type ImportSummary } from "@/server/imports/service";
import { db } from "@/server/db";
import { PERSON_CHANGED_ERROR } from "@/server/action-errors";

const startSchema = z.object({
  files: z.array(z.object({ name: z.string().max(255), size: z.number().int().min(0) })).min(1).max(MAX_BATCH_FILES),
  allowDuplicates: z.boolean(),
  /** Persona que mostraba la pantalla: si ya no es la activa, no se importa nada. */
  person: z.string().max(64),
});

export async function startImportAction(input: unknown): Promise<{ ok: true; batchId: string } | { ok: false; error: string }> {
  const ctx = await authorizePatient("edit");
  if (!ctx) return { ok: false, error: "No tenés permiso para realizar esta acción." };
  const parsed = startSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: `Elegí entre 1 y ${MAX_BATCH_FILES} archivos.` };
  if (parsed.data.person !== ctx.patientId) return { ok: false, error: PERSON_CHANGED_ERROR };
  const r = await createImportBatch(ctx.patientId, ctx.user.id, parsed.data.files, parsed.data.allowDuplicates, await requestContext());
  return r.ok ? { ok: true, batchId: r.batchId } : r;
}

/** Sube UN archivo. Cada llamada es independiente: un error no corta la importación. */
export async function uploadImportItemAction(formData: FormData): Promise<ItemOutcome | { status: "ERROR"; error: string }> {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return { status: "ERROR", error: "Sesión vencida." };
  const batchId = formData.get("batchId");
  const position = Number(formData.get("position"));
  if (typeof batchId !== "string" || batchId.length > 64 || !Number.isInteger(position) || position < 0 || position >= MAX_BATCH_FILES) return { status: "ERROR", error: "Datos inválidos." };
  const file = formData.get("file");
  let upload: { name: string; size: number; bytes: Uint8Array } | null = null;
  if (file instanceof File && file.size > 0) {
    upload = file.size > MAX_FILE_BYTES ? { name: file.name, size: file.size, bytes: new Uint8Array() } : { name: file.name, size: file.size, bytes: new Uint8Array(await file.arrayBuffer()) };
  } else if (Number(formData.get("size")) > MAX_FILE_BYTES) {
    // El navegador no lo envía si supera el máximo: se registra igual el motivo.
    upload = { name: String(formData.get("name") ?? "archivo"), size: Number(formData.get("size")), bytes: new Uint8Array() };
  }
  const r = await uploadImportItem(ctx.patientId, ctx.user.id, batchId, position, upload, await requestContext());
  return r ?? { status: "ERROR", error: "El archivo no corresponde a esta importación." };
}

export async function finishImportAction(batchId: string): Promise<boolean> {
  const ctx = await authorizePatient("edit");
  if (!ctx || typeof batchId !== "string" || batchId.length > 64) return false;
  const ok = await finishImportUpload(ctx.patientId, batchId);
  revalidatePath("/patient", "layout");
  return ok;
}

/** Progreso para la pantalla de la importación (sólo de una importación propia). */
export async function importProgressAction(batchId: string): Promise<ImportSummary | null> {
  const ctx = await authorizePatient("edit");
  if (!ctx || typeof batchId !== "string" || batchId.length > 64) return null;
  const own = await db.importBatch.findFirst({ where: { id: batchId, patientId: ctx.patientId }, select: { id: true } });
  return own ? importBatchSummary(batchId) : null;
}

/**
 * Fase 10 — Conectores (EXPERIMENTAL, sólo simulados). Trae información de un sistema externo
 * simulado para la persona activa. Los resultados entran PENDIENTES de revisión.
 */
export async function importFromConnectorAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("edit", formData);
  const connectorId = formData.get("connectorId");
  if (!ctx || typeof connectorId !== "string") return;
  const { availableConnectors } = await import("@/server/connectors/mock-lab");
  const { ingestExternalBundle } = await import("@/server/connectors/ingest");
  const connector = availableConnectors().find((c) => c.id === connectorId);
  if (!connector) return;
  // Simulado: el "identificador en el laboratorio" es el propio id interno. A futuro se vincula con consentimiento.
  const bundle = await connector.fetch({ patientRef: ctx.patientId.slice(-8) });
  await ingestExternalBundle(ctx.patientId, ctx.user.id, bundle, await requestContext());
  revalidatePath("/patient", "layout");
}
