import "server-only";
import { db } from "@/server/db";

/**
 * "Comparar estudios": dos análisis lado a lado, SÓLO con los parámetros equivalentes
 * (mismo indicador normalizado) confirmados en ambos. No calcula diferencias ni marca subas o
 * bajas: no interpreta cambios. Todo filtrado por el paciente de la sesión.
 */

export type ComparableRecord = { id: string; title: string; occurredOn: Date; institution: string | null; resultCount: number };

export async function listComparableRecords(patientId: string): Promise<ComparableRecord[]> {
  const records = await db.medicalRecord.findMany({
    where: { patientId, measurements: { some: { reviewStatus: "CONFIRMED" } } },
    orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }],
    take: 200,
    select: { id: true, title: true, occurredOn: true, institution: { select: { name: true } }, _count: { select: { measurements: { where: { reviewStatus: "CONFIRMED" } } } } },
  });
  return records.map((r) => ({ id: r.id, title: r.title, occurredOn: r.occurredOn, institution: r.institution?.name ?? null, resultCount: r._count.measurements }));
}

type Side = { valueText: string; unit: string | null; reference: string | null; flag: string | null };
export type ComparisonRow = { key: string; name: string; a: Side; b: Side; sameUnit: boolean };

const refOf = (low: { toNumber(): number } | null, high: { toNumber(): number } | null, unit: string | null, text: string | null) => {
  const n = (d: { toNumber(): number }) => String(d.toNumber()).replace(".", ",");
  const u = unit ? ` ${unit}` : "";
  if (low && high) return `${n(low)} – ${n(high)}${u}`;
  if (high) return `< ${n(high)}${u}`;
  if (low) return `> ${n(low)}${u}`;
  return text;
};

export async function compareRecords(patientId: string, aId: string, bId: string) {
  if (!aId || !bId || aId === bId || aId.length > 64 || bId.length > 64) return null;
  const select = {
    id: true,
    title: true,
    occurredOn: true,
    institution: { select: { name: true } },
    measurements: {
      where: { reviewStatus: "CONFIRMED" as const },
      orderBy: { createdAt: "asc" as const },
      select: { normalizedKey: true, originalName: true, valueText: true, unit: true, refLow: true, refHigh: true, refText: true, documentFlag: true, concept: { select: { displayName: true } } },
    },
  };
  const [a, b] = await Promise.all([
    db.medicalRecord.findFirst({ where: { id: aId, patientId }, select }),
    db.medicalRecord.findFirst({ where: { id: bId, patientId }, select }),
  ]);
  if (!a || !b) return null;
  // El más antiguo a la izquierda, para leer en orden cronológico.
  const [first, second] = a.occurredOn <= b.occurredOn ? [a, b] : [b, a];
  const bMap = new Map(second.measurements.map((m) => [m.normalizedKey, m]));
  const rows: ComparisonRow[] = [];
  for (const m of first.measurements) {
    const other = bMap.get(m.normalizedKey);
    if (!other) continue;
    rows.push({
      key: m.normalizedKey,
      name: m.concept?.displayName ?? m.originalName,
      a: { valueText: m.valueText, unit: m.unit, reference: refOf(m.refLow, m.refHigh, m.unit, m.refText), flag: m.documentFlag },
      b: { valueText: other.valueText, unit: other.unit, reference: refOf(other.refLow, other.refHigh, other.unit, other.refText), flag: other.documentFlag },
      sameUnit: (m.unit ?? "").toLowerCase() === (other.unit ?? "").toLowerCase(),
    });
  }
  const meta = (r: typeof a) => ({ id: r.id, title: r.title, occurredOn: r.occurredOn, institution: r.institution?.name ?? null, total: r.measurements.length });
  return { first: meta(first), second: meta(second), rows, onlyFirst: first.measurements.length - rows.length, onlySecond: second.measurements.length - rows.length };
}
