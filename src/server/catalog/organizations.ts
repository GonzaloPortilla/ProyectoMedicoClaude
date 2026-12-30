import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { OrganizationType } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { audit, type AuditContext } from "@/server/audit/log";
import { normalizeText } from "@/lib/text";

/**
 * INSTITUCIONES DE SALUD (Fase 10).
 *
 * Dos niveles:
 * - `HealthcareOrganization`: catálogo GLOBAL curado por administración (o, a futuro, por
 *   conectores). Tipo: hospital, clínica, laboratorio, centro de diagnóstico, consultorio,
 *   farmacia u otro. No contiene datos de pacientes.
 * - `Institution`: el nombre que escribió cada paciente (privado). Si coincide con una
 *   organización del catálogo se vincula (`organizationId`), sin cambiar lo que escribió.
 *
 * Así se evita depender sólo de texto libre y se mantiene compatibilidad con lo cargado antes.
 */

export const ORGANIZATION_TYPES: readonly OrganizationType[] = ["HOSPITAL", "CLINIC", "LABORATORY", "DIAGNOSTIC_CENTER", "MEDICAL_OFFICE", "PHARMACY", "OTHER"];
export const ORGANIZATION_TYPE_LABELS: Record<OrganizationType, string> = {
  HOSPITAL: "Hospital",
  CLINIC: "Clínica / sanatorio",
  LABORATORY: "Laboratorio",
  DIAGNOSTIC_CENTER: "Centro de diagnóstico",
  MEDICAL_OFFICE: "Consultorio",
  PHARMACY: "Farmacia",
  OTHER: "Otro",
};

type Tx = Prisma.TransactionClient;

export type OrganizationInput = { name: string; type: OrganizationType; city: string | null; province: string | null; taxId: string | null; website: string | null };

export async function createOrganization(adminUserId: string, input: OrganizationInput, ctx: AuditContext = {}) {
  const normalizedName = normalizeText(input.name);
  const dup = await db.healthcareOrganization.findFirst({ where: { normalizedName, city: input.city }, select: { id: true } });
  if (dup) return { ok: false as const, field: "name", error: "Ya existe una institución con ese nombre en esa ciudad." };
  const org = await db.healthcareOrganization.create({ data: { ...input, name: input.name.trim(), normalizedName, source: "ADMIN", verifiedAt: new Date() }, select: { id: true } });
  // Vincula los nombres que ya habían escrito los pacientes (sin modificar su texto).
  const linked = await linkInstitutionsTo(org.id, normalizedName, input.type);
  await audit({ action: "ORGANIZATION_CHANGED", actorType: "ADMIN", actorUserId: adminUserId, resourceType: "HEALTHCARE_ORGANIZATION", resourceId: org.id, metadata: { kind: "created", count: linked } }, ctx);
  return { ok: true as const, id: org.id };
}

export async function setOrganizationActive(adminUserId: string, id: string, active: boolean, ctx: AuditContext = {}) {
  const r = await db.healthcareOrganization.updateMany({ where: { id }, data: { active } });
  if (r.count) await audit({ action: "ORGANIZATION_CHANGED", actorType: "ADMIN", actorUserId: adminUserId, resourceType: "HEALTHCARE_ORGANIZATION", resourceId: id, metadata: { kind: active ? "activated" : "deactivated" } }, ctx);
  return r.count > 0;
}

/** Vincula las instituciones privadas de pacientes con el mismo nombre normalizado. Devuelve cuántas. */
async function linkInstitutionsTo(organizationId: string, normalizedName: string, type: OrganizationType) {
  const r = await db.institution.updateMany({ where: { normalizedName, organizationId: null }, data: { organizationId, type } });
  return r.count;
}

/** Organización del catálogo para un nombre escrito por un paciente (coincidencia exacta normalizada). */
export async function matchOrganization(tx: Tx | typeof db, normalizedName: string) {
  const matches = await tx.healthcareOrganization.findMany({ where: { normalizedName, active: true }, select: { id: true, type: true }, take: 2 });
  // Si hay homónimos (misma marca en dos ciudades) no se adivina: queda sin vincular.
  return matches.length === 1 ? matches[0]! : null;
}

export function listOrganizations() {
  return db.healthcareOrganization.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    take: 300,
    select: { id: true, name: true, type: true, city: true, province: true, source: true, active: true, _count: { select: { institutions: true, professionals: true } } },
  });
}
