import "server-only";
import type { FavoriteTarget } from "@/generated/prisma/enums";
import { db } from "@/server/db";

/**
 * "Información destacada": estudios, informes, documentos o eventos que el paciente marcó como
 * importantes. Son privados del paciente. Antes de marcar se verifica que el elemento sea suyo.
 */

export const FAVORITE_TARGETS = ["RECORD", "SURGERY", "HOSPITALIZATION", "VACCINATION"] as const satisfies readonly FavoriteTarget[];

async function ownsTarget(patientId: string, type: FavoriteTarget, id: string): Promise<boolean> {
  if (!id || id.length > 64) return false;
  const where = { id, patientId };
  switch (type) {
    case "RECORD":
      return !!(await db.medicalRecord.findFirst({ where, select: { id: true } }));
    case "SURGERY":
      return !!(await db.surgery.findFirst({ where, select: { id: true } }));
    case "HOSPITALIZATION":
      return !!(await db.hospitalization.findFirst({ where, select: { id: true } }));
    case "VACCINATION":
      return !!(await db.vaccination.findFirst({ where, select: { id: true } }));
  }
}

/** Marca o desmarca. Devuelve el estado final, o null si el elemento no es del paciente. */
export async function setFavorite(patientId: string, type: FavoriteTarget, targetId: string, on: boolean): Promise<boolean | null> {
  if (!(await ownsTarget(patientId, type, targetId))) return null;
  if (on) {
    await db.favorite.upsert({ where: { patientId_targetType_targetId: { patientId, targetType: type, targetId } }, create: { patientId, targetType: type, targetId }, update: {} });
  } else {
    await db.favorite.deleteMany({ where: { patientId, targetType: type, targetId } });
  }
  return on;
}

export async function favoriteIds(patientId: string, type: FavoriteTarget): Promise<Set<string>> {
  const rows = await db.favorite.findMany({ where: { patientId, targetType: type }, select: { targetId: true } });
  return new Set(rows.map((r) => r.targetId));
}

export type HighlightItem = { key: string; type: FavoriteTarget; targetId: string; title: string; subtitle: string | null; date: Date | null; href: string; categorySlug: string };

/** Lista de destacados con sus datos actuales (sólo del paciente; los borrados desaparecen). */
export async function listHighlights(patientId: string, take = 50): Promise<HighlightItem[]> {
  const favs = await db.favorite.findMany({ where: { patientId }, orderBy: { createdAt: "desc" }, take });
  const ids = (t: FavoriteTarget) => favs.filter((f) => f.targetType === t).map((f) => f.targetId);
  const [records, surgeries, hospitalizations, vaccinations] = await Promise.all([
    db.medicalRecord.findMany({ where: { patientId, id: { in: ids("RECORD") } }, select: { id: true, title: true, occurredOn: true, category: { select: { slug: true, name: true } }, institution: { select: { name: true } } } }),
    db.surgery.findMany({ where: { patientId, id: { in: ids("SURGERY") } }, select: { id: true, name: true, performedOn: true } }),
    db.hospitalization.findMany({ where: { patientId, id: { in: ids("HOSPITALIZATION") } }, select: { id: true, reason: true, admittedOn: true } }),
    db.vaccination.findMany({ where: { patientId, id: { in: ids("VACCINATION") } }, select: { id: true, name: true, dose: true, administeredOn: true } }),
  ]);
  const out: HighlightItem[] = [];
  for (const f of favs) {
    const k = `${f.targetType}:${f.targetId}`;
    if (f.targetType === "RECORD") {
      const r = records.find((x) => x.id === f.targetId);
      if (r) out.push({ key: k, type: "RECORD", targetId: r.id, title: r.title, subtitle: [r.category.name, r.institution?.name].filter(Boolean).join(" · "), date: r.occurredOn, href: `/patient/documents/${r.id}`, categorySlug: r.category.slug });
    } else if (f.targetType === "SURGERY") {
      const s = surgeries.find((x) => x.id === f.targetId);
      if (s) out.push({ key: k, type: "SURGERY", targetId: s.id, title: s.name, subtitle: "Cirugía", date: s.performedOn, href: "/patient/health#surgery", categorySlug: "cirugias" });
    } else if (f.targetType === "HOSPITALIZATION") {
      const h = hospitalizations.find((x) => x.id === f.targetId);
      if (h) out.push({ key: k, type: "HOSPITALIZATION", targetId: h.id, title: `Internación: ${h.reason}`, subtitle: "Internación", date: h.admittedOn, href: "/patient/health#hospitalization", categorySlug: "internaciones" });
    } else {
      const v = vaccinations.find((x) => x.id === f.targetId);
      if (v) out.push({ key: k, type: "VACCINATION", targetId: v.id, title: v.dose ? `${v.name} (${v.dose})` : v.name, subtitle: "Vacuna", date: v.administeredOn, href: "/patient/health#vaccination", categorySlug: "vacunas" });
    }
  }
  return out;
}
