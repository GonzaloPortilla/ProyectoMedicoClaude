import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { MetricType } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { METRICS, type MetricKey } from "@/features/metrics/config";

/**
 * MÉTRICAS PERSONALES (peso, presión, frecuencia cardíaca, temperatura, glucemia, saturación).
 *
 * - Siempre quedan marcadas como ingresadas manualmente por el paciente (`source: PATIENT`).
 * - Viven en su propia tabla: nunca se mezclan con los resultados de laboratorio
 *   (`medical_measurements`). Evolución las muestra aparte o superpuestas pero diferenciadas.
 * - No se interpretan: no hay alertas ni "valores normales".
 */
export type MetricInput = { type: MetricType; value: number; value2: number | null; measuredAt: Date; note: string | null };
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: string };

export function validateMetric(input: MetricInput, now: Date = new Date()): Result {
  const def = METRICS[input.type as MetricKey];
  if (!def) return { ok: false, field: "type", error: "Elegí qué querés registrar." };
  if (!Number.isFinite(input.value) || input.value < def.min || input.value > def.max) return { ok: false, field: "value", error: `Revisá el valor: tiene que estar entre ${def.min} y ${def.max} ${def.unit}.` };
  if (def.second) {
    if (input.value2 === null || !Number.isFinite(input.value2) || input.value2 < def.second.min || input.value2 > def.second.max) return { ok: false, field: "value2", error: `Revisá la ${def.second.label.toLowerCase()}: entre ${def.second.min} y ${def.second.max} ${def.unit}.` };
    if (input.value2 >= input.value) return { ok: false, field: "value2", error: "La mínima tiene que ser menor que la máxima." };
  } else if (input.value2 !== null) return { ok: false, field: "value2", error: "Este dato tiene un solo valor." };
  if (input.measuredAt.getTime() > now.getTime() + 5 * 60_000) return { ok: false, field: "measuredAt", error: "La fecha no puede ser futura." };
  if (input.measuredAt.getUTCFullYear() < 1900) return { ok: false, field: "measuredAt", error: "Fecha no válida." };
  return { ok: true };
}

export async function addMetric(patientId: string, userId: string, input: MetricInput, ctx: AuditContext = {}): Promise<Result<{ id: string }>> {
  const v = validateMetric(input);
  if (!v.ok) return v;
  const def = METRICS[input.type as MetricKey];
  const m = await db.personalMetric.create({
    data: { patientId, createdById: userId, source: "PATIENT", type: input.type, value: new Prisma.Decimal(input.value), value2: input.value2 === null ? null : new Prisma.Decimal(input.value2), unit: def.unit, measuredAt: input.measuredAt, note: input.note },
    select: { id: true },
  });
  await audit({ action: "HEALTH_ENTRY_CREATED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "HEALTH_ENTRY", resourceId: m.id, metadata: { kind: "metric" } }, ctx);
  return { ok: true, id: m.id };
}

export async function deleteMetric(patientId: string, userId: string, id: string, ctx: AuditContext = {}) {
  const r = await db.personalMetric.deleteMany({ where: { id, patientId } });
  if (r.count) await audit({ action: "HEALTH_ENTRY_DELETED", actorType: "PATIENT", actorUserId: userId, subjectPatientId: patientId, resourceType: "HEALTH_ENTRY", resourceId: id, metadata: { kind: "metric" } }, ctx);
  return r.count > 0;
}

export async function listMetrics(patientId: string, opts: { type?: MetricType; take?: number } = {}) {
  return db.personalMetric.findMany({ where: { patientId, ...(opts.type ? { type: opts.type } : {}) }, orderBy: { measuredAt: "desc" }, take: opts.take ?? 100 });
}

export async function metricSeries(patientId: string, type: MetricType) {
  return db.personalMetric.findMany({ where: { patientId, type }, orderBy: { measuredAt: "asc" }, take: 1000 });
}

export type MetricSummary = { type: MetricKey; count: number; last: { value: string; date: Date } };

export async function metricSummaries(patientId: string): Promise<MetricSummary[]> {
  const rows = await db.personalMetric.findMany({ where: { patientId }, orderBy: { measuredAt: "desc" }, select: { type: true, value: true, value2: true, measuredAt: true }, take: 5000 });
  const map = new Map<MetricKey, MetricSummary>();
  for (const r of rows) {
    const t = r.type as MetricKey;
    const s = map.get(t);
    if (s) s.count++;
    else map.set(t, { type: t, count: 1, last: { value: r.value2 ? `${Number(r.value)}/${Number(r.value2)}` : String(Number(r.value)).replace(".", ","), date: r.measuredAt } });
  }
  return [...map.values()];
}
