/**
 * Al iniciar el servidor (runtime Node), arranca el worker de la cola de trabajos en el mismo
 * proceso: para el MVP no hace falta otro servicio. Con JOBS_WORKER=off se desactiva (por ejemplo
 * si se corre `npm run jobs:work` como proceso aparte o en varias instancias).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.JOBS_WORKER === "off" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { startWorker } = await import("@/server/jobs/worker");
  startWorker({ concurrency: Number(process.env.JOBS_CONCURRENCY ?? 2) || 2 });
}
