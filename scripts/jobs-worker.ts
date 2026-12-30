/**
 * Worker de la cola como proceso independiente (opcional):
 *   JOBS_WORKER=off en el servidor web y, aparte:  npm run jobs:work
 * Con --once procesa lo pendiente y termina (útil en cron o para pruebas).
 */
import "dotenv/config";
import { drainJobs, enqueuePeriodic, startWorker } from "@/server/jobs/worker";
import { db } from "@/server/db";

if (process.argv.includes("--once")) {
  enqueuePeriodic()
    .then(() => drainJobs())
    .then((n) => console.info(`Trabajos procesados: ${n}`))
    .catch((e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
} else {
  const w = startWorker({ concurrency: Number(process.env.JOBS_CONCURRENCY ?? 2) || 2 });
  const stop = () => {
    w.stop();
    void db.$disconnect().finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
