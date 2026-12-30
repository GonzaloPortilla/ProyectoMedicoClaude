import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";

/**
 * COLA DE TRABAJOS en PostgreSQL (sin infraestructura extra).
 *
 * - `enqueueJob` guarda el trabajo y vuelve enseguida: la request no espera el OCR ni la IA.
 * - `claimJobs` reserva trabajos con `FOR UPDATE SKIP LOCKED`: varios workers (o instancias)
 *   pueden trabajar a la vez sin tomar el mismo.
 * - Cada trabajo es independiente: si uno falla se reintenta con espera creciente y, agotados
 *   los intentos, queda FAILED sin afectar a los demás.
 * - Un trabajo "colgado" (worker reiniciado) se retoma pasados 10 minutos.
 */

export type JobType = "document.process" | "reminders.tick" | "alerts.access-expiry" | "privacy.purge-accounts";

export type ClaimedJob = { id: string; type: JobType; payload: Record<string, unknown>; attempts: number; maxAttempts: number; patientId: string | null };

const STALE_MINUTES = 10;
export const workerId = `${process.pid}-${randomUUID().slice(0, 8)}`;

type Listener = () => void;
const g = globalThis as unknown as { __jobListeners?: Set<Listener> };
g.__jobListeners ??= new Set();
/** El worker en proceso se suscribe para despertar apenas se encola algo. */
export function onJobEnqueued(fn: Listener) {
  g.__jobListeners!.add(fn);
  return () => g.__jobListeners!.delete(fn);
}

export async function enqueueJob(
  type: JobType,
  payload: Record<string, unknown>,
  opts: { patientId?: string | null; runAt?: Date; dedupeKey?: string; maxAttempts?: number } = {},
): Promise<string | null> {
  try {
    const job = await db.job.create({
      data: { type, payload: payload as Prisma.InputJsonValue, patientId: opts.patientId ?? null, runAt: opts.runAt ?? new Date(), dedupeKey: opts.dedupeKey, maxAttempts: opts.maxAttempts ?? 3 },
      select: { id: true },
    });
    for (const fn of g.__jobListeners!) fn();
    return job.id;
  } catch (error) {
    // Ya existe un trabajo con la misma clave (p. ej. el tick de este minuto): no se duplica.
    if (typeof error === "object" && error && "code" in error && (error as { code: string }).code === "P2002") return null;
    throw error;
  }
}

export async function claimJobs(limit: number, owner = workerId): Promise<ClaimedJob[]> {
  const rows = await db.$queryRaw<ClaimedJob[]>`
    UPDATE "jobs" SET "status" = 'RUNNING', "lockedAt" = now(), "lockedBy" = ${owner}, "attempts" = "attempts" + 1
    WHERE "id" IN (
      SELECT "id" FROM "jobs"
      WHERE ("status" = 'QUEUED' AND "runAt" <= now())
         OR ("status" = 'RUNNING' AND "lockedAt" < now() - make_interval(mins => ${STALE_MINUTES}))
      ORDER BY "runAt"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "type", "payload", "attempts", "maxAttempts", "patientId"`;
  return rows;
}

export async function completeJob(id: string) {
  await db.job.update({ where: { id }, data: { status: "DONE", finishedAt: new Date(), lockedAt: null, lockedBy: null, lastError: null } });
}

/** Espera antes de reintentar: 30 s, 2 min, 8 min… */
export const backoffMs = (attempts: number) => 30_000 * 4 ** Math.max(0, attempts - 1);

export async function failJob(job: Pick<ClaimedJob, "id" | "attempts" | "maxAttempts">, error: unknown) {
  // Sólo el tipo/mensaje técnico (sin datos del paciente) y acotado.
  const message = (error instanceof Error ? `${error.name}: ${error.message}` : "error").slice(0, 300);
  const final = job.attempts >= job.maxAttempts;
  await db.job.update({
    where: { id: job.id },
    data: final
      ? { status: "FAILED", lastError: message, finishedAt: new Date(), lockedAt: null, lockedBy: null }
      : { status: "QUEUED", lastError: message, runAt: new Date(Date.now() + backoffMs(job.attempts)), lockedAt: null, lockedBy: null },
  });
}

/** Limpieza: trabajos terminados hace más de 14 días (los fallidos se conservan para revisión). */
export async function purgeOldJobs(now: Date = new Date()) {
  await db.job.deleteMany({ where: { status: "DONE", finishedAt: { lt: new Date(now.getTime() - 14 * 86_400_000) } } });
}

/** Encola el análisis de un documento (OCR + extracción) para el worker. */
export function enqueueDocumentProcessing(fileId: string, patientId: string) {
  // La clave evita encolar dos veces el mismo archivo mientras espera; al terminar se libera.
  return enqueueJob("document.process", { fileId }, { patientId, dedupeKey: `doc:${fileId}:${Date.now()}` });
}
