import "server-only";
import { db } from "@/server/db";
import { processDocument } from "@/server/documents/process";
import { notify } from "@/server/notifications/notify";
import { notificationTargets } from "@/server/persons/access";
import { purgeDueAccounts } from "@/server/privacy/deletion";
import { runAccessExpiryAlerts } from "@/server/notifications/alerts";
import { runDueReminders } from "@/server/reminders/service";
import { notifyIfImportFinished } from "@/server/imports/service";
import { purgeOldJobs, type ClaimedJob, type JobType } from "@/server/jobs/queue";

/** Qué hace cada tipo de trabajo. Un error lanzado acá se reintenta (queue.failJob). */
export const handlers: Record<JobType, (job: ClaimedJob) => Promise<void>> = {
  "document.process": async (job) => {
    const fileId = String(job.payload.fileId ?? "");
    if (!fileId) return;
    const status = await processDocument(fileId);
    if (status === null) return; // ya procesado o tomado por otro worker
    await afterDocumentProcessed(fileId);
  },
  "reminders.tick": async () => {
    await runDueReminders();
  },
  "alerts.access-expiry": async () => {
    await runAccessExpiryAlerts();
    await purgeOldJobs();
  },
  "privacy.purge-accounts": async () => {
    await purgeDueAccounts();
  },
};

/** Avisa al paciente: por documento, o UNA sola vez al terminar una importación masiva (sin spam). */
export async function afterDocumentProcessed(fileId: string) {
  const ex = await db.documentExtraction.findUnique({
    where: { fileId },
    select: { status: true, recordId: true, patientId: true, record: { select: { title: true, importItems: { select: { batchId: true }, take: 1 } } } },
  });
  if (!ex) return;
  const batchId = ex.record.importItems[0]?.batchId;
  if (batchId) {
    await notifyIfImportFinished(batchId);
    return;
  }
  const title = `«${ex.record.title}»`;
  // Titular o, para una persona a cargo, sus responsables activos (Fase 10).
  const targets = await notificationTargets(ex.patientId);
  const send = (input: Parameters<typeof notify>[2]) => Promise.all(targets.map((u) => notify(u, "processing", input)));
  if (ex.status === "FAILED") {
    await send({ type: "DOCUMENT_PROCESSED", title: `No pudimos leer ${title}. El archivo se guardó igual.`, href: `/patient/documents/${ex.recordId}`, dedupeKey: `doc:${fileId}:failed` });
    return;
  }
  const pending = await db.medicalMeasurement.count({ where: { recordId: ex.recordId, reviewStatus: "PENDING" } });
  if (pending > 0) {
    await send({ type: "RESULTS_TO_REVIEW", title: `Encontramos ${pending} resultado${pending === 1 ? "" : "s"} para revisar en ${title}.`, href: `/patient/documents/${ex.recordId}/review`, dedupeKey: `doc:${fileId}:review` });
  } else {
    await send({ type: "DOCUMENT_PROCESSED", title: `Tu estudio ${title} terminó de procesarse.`, href: `/patient/documents/${ex.recordId}`, dedupeKey: `doc:${fileId}:done` });
  }
}
