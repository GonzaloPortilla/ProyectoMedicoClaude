import "server-only";
import { claimJobs, completeJob, enqueueJob, failJob, onJobEnqueued, workerId, type ClaimedJob } from "@/server/jobs/queue";
import { handlers } from "@/server/jobs/handlers";

/**
 * WORKER de la cola. Corre en segundo plano (dentro del servidor de Next vía instrumentation.ts,
 * o como proceso aparte con `npm run jobs:work`). Nunca bloquea una request:
 * - toma trabajos con SKIP LOCKED, de a pocos (concurrencia limitada: el OCR usa CPU);
 * - cada trabajo se ejecuta aislado: un error sólo afecta a ese trabajo;
 * - cada minuto encola el "tick" de recordatorios y cada 5 el de vencimientos (deduplicados por
 *   minuto, así varias instancias no los repiten).
 */

export type WorkerOptions = { concurrency?: number; pollMs?: number; periodic?: boolean };

/** Ejecuta un trabajo y registra el resultado. Exportado para tests. */
export async function runJob(job: ClaimedJob) {
  const handler = handlers[job.type];
  try {
    if (!handler) throw new Error(`Tipo de trabajo desconocido: ${job.type}`);
    await handler(job);
    await completeJob(job.id);
  } catch (error) {
    console.error(`[jobs] ${job.type} falló (intento ${job.attempts}/${job.maxAttempts})`, error instanceof Error ? error.message : "error");
    await failJob(job, error);
  }
}

/** Procesa lo que haya en la cola hasta vaciarla (tests y script). */
export async function drainJobs(opts: { concurrency?: number; maxRounds?: number } = {}) {
  let total = 0;
  for (let round = 0; round < (opts.maxRounds ?? 100); round++) {
    const jobs = await claimJobs(opts.concurrency ?? 2);
    if (jobs.length === 0) break;
    await Promise.all(jobs.map(runJob));
    total += jobs.length;
  }
  return total;
}

export async function enqueuePeriodic(now: Date = new Date()) {
  const minute = Math.floor(now.getTime() / 60_000);
  await enqueueJob("reminders.tick", {}, { dedupeKey: `reminders:${minute}`, maxAttempts: 1 });
  if (minute % 5 === 0) await enqueueJob("alerts.access-expiry", {}, { dedupeKey: `access-expiry:${minute}`, maxAttempts: 1 });
  // Fase 10: purga de cuentas cuyo plazo de gracia venció (una vez por hora).
  if (minute % 60 === 7) await enqueueJob("privacy.purge-accounts", {}, { dedupeKey: `purge-accounts:${minute}`, maxAttempts: 1 });
}

const g = globalThis as unknown as { __jobWorker?: { stop: () => void } };

export function startWorker(opts: WorkerOptions = {}) {
  if (g.__jobWorker) return g.__jobWorker;
  const concurrency = opts.concurrency ?? 2;
  const pollMs = opts.pollMs ?? 5000;
  let running = 0;
  let stopped = false;
  let wake: (() => void) | null = null;

  const fill = async () => {
    if (stopped || running >= concurrency) return;
    let jobs: ClaimedJob[] = [];
    try {
      jobs = await claimJobs(concurrency - running);
    } catch (error) {
      console.error("[jobs] No se pudo leer la cola", error instanceof Error ? error.message : "error");
      return;
    }
    for (const job of jobs) {
      running++;
      void runJob(job).finally(() => {
        running--;
        void fill();
      });
    }
  };

  const unsubscribe = onJobEnqueued(() => wake?.());
  const loop = async () => {
    let lastPeriodic = 0;
    while (!stopped) {
      if (opts.periodic !== false && Date.now() - lastPeriodic >= 60_000) {
        lastPeriodic = Date.now();
        await enqueuePeriodic().catch((e) => console.error("[jobs] periódicos", e instanceof Error ? e.message : "error"));
      }
      await fill();
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, pollMs);
        wake = () => {
          clearTimeout(t);
          resolve();
        };
      });
      wake = null;
    }
  };
  void loop();
  console.info(`[jobs] Worker ${workerId} iniciado (concurrencia ${concurrency}).`);
  g.__jobWorker = {
    stop: () => {
      stopped = true;
      unsubscribe();
      wake?.();
      g.__jobWorker = undefined;
    },
  };
  return g.__jobWorker;
}
