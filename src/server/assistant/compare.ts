import "server-only";
import { db } from "@/server/db";

/**
 * "Comparar estudios": dos análisis lado a lado. No calcula diferencias ni marca subas o bajas:
 * no interpreta cambios. Todo filtrado por el paciente de la sesión.
 *
 * Equivalencia CONSERVADORA: dos resultados se muestran lado a lado sólo si coinciden el
 * indicador normalizado, el nombre con que figura en cada informe (que suele reflejar la muestra
 * y el método: "LDL calculado" ≠ "LDL directo", "en ayunas") y la unidad. Si algo difiere, se
 * listan aparte como "no comparables directamente", con el motivo. Ante la duda, no se compara.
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

type Side = { originalName: string; valueText: string; unit: string | null; reference: string | null; flag: string | null };
export type ComparisonRow = { key: string; name: string; a: Side; b: Side; refsDiffer: boolean };
export type UncertainReason = "names" | "units";
export type UncertainRow = { key: string; name: string; a: Side; b: Side; reasons: UncertainReason[] };

const norm = (v: string | null) => (v ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9%/]+/g, " ").trim();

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
  const uncertain: UncertainRow[] = [];
  const side = (x: (typeof first.measurements)[number]): Side => ({ originalName: x.originalName, valueText: x.valueText, unit: x.unit, reference: refOf(x.refLow, x.refHigh, x.unit, x.refText), flag: x.documentFlag });
  for (const m of first.measurements) {
    const other = bMap.get(m.normalizedKey);
    if (!other) continue;
    const reasons: UncertainReason[] = [];
    if (norm(m.originalName) !== norm(other.originalName)) reasons.push("names");
    if (norm(m.unit) !== norm(other.unit)) reasons.push("units");
    const name = m.concept?.displayName ?? m.originalName;
    if (reasons.length) {
      uncertain.push({ key: m.normalizedKey, name, a: side(m), b: side(other), reasons });
      continue;
    }
    const a = side(m);
    const b = side(other);
    rows.push({ key: m.normalizedKey, name, a, b, refsDiffer: norm(a.reference) !== norm(b.reference) });
  }
  const meta = (r: typeof a) => ({ id: r.id, title: r.title, occurredOn: r.occurredOn, institution: r.institution?.name ?? null, total: r.measurements.length });
  const paired = rows.length + uncertain.length;
  return {
    first: meta(first),
    second: meta(second),
    rows,
    uncertain,
    differentInstitution: (first.institution?.name ?? null) !== (second.institution?.name ?? null),
    onlyFirst: first.measurements.length - paired,
    onlySecond: second.measurements.length - paired,
  };
}
