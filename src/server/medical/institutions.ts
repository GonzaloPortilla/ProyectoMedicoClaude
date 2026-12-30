import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { normalizeText } from "@/lib/text";
import { matchOrganization } from "@/server/catalog/organizations";

type Tx = Prisma.TransactionClient;

/** Devuelve la institución del paciente con ese nombre (sin distinguir acentos/mayúsculas), o la crea. */
export async function upsertInstitution(tx: Tx, patientId: string, name: string | null | undefined): Promise<{ id: string; name: string } | null> {
  const clean = name?.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const normalizedName = normalizeText(clean);
  // Fase 10: si el nombre coincide con una institución del catálogo, se vincula (sin cambiar el texto).
  const org = await matchOrganization(tx, normalizedName);
  return tx.institution.upsert({
    where: { patientId_normalizedName: { patientId, normalizedName } },
    create: { patientId, name: clean, normalizedName, organizationId: org?.id ?? null, type: org?.type ?? null },
    update: {},
    select: { id: true, name: true },
  });
}
