import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { ProfessionalVerificationStatus } from "@/generated/prisma/enums";
import { db } from "@/server/db";
import { normalizeText } from "@/lib/text";

/**
 * PROFESIONALES ESTRUCTURADOS (Fase 10).
 *
 * `HealthcareProfessional` es un catálogo global: nombre, matrícula, jurisdicción,
 * especialidad e institución. Hoy se alimenta de las cuentas de médicos verificadas a mano
 * por un administrador (VERIFIED_MANUAL). Queda preparado para una validación automática
 * contra registros oficiales (REFEPS / colegios): `verificationSource`, `registryCheckedAt` y
 * el estado VERIFIED_REGISTRY. NO se consulta ningún registro real todavía.
 *
 * Los textos libres históricos (`professionalName`) se conservan: el vínculo estructurado es
 * adicional, nunca reemplaza lo que el paciente escribió.
 */

type Tx = Prisma.TransactionClient;

const fromDoctorStatus = (s: string): ProfessionalVerificationStatus => (s === "VERIFIED" ? "VERIFIED_MANUAL" : s === "REJECTED" ? "REJECTED" : "UNVERIFIED");

/** Ficha del catálogo para una cuenta de médico (la crea o la sincroniza). */
export async function ensureProfessionalForDoctor(doctorUserId: string, tx: Tx | typeof db = db): Promise<string | null> {
  const doctor = await tx.user.findUnique({
    where: { id: doctorUserId },
    select: { firstName: true, lastName: true, doctorProfile: { select: { specialty: true, licenseNumber: true, jurisdiction: true, verificationStatus: true, verifiedAt: true } } },
  });
  if (!doctor?.doctorProfile) return null;
  const p = doctor.doctorProfile;
  const data = {
    firstName: doctor.firstName,
    lastName: doctor.lastName,
    normalizedName: normalizeText(`${doctor.firstName} ${doctor.lastName}`),
    specialty: p.specialty,
    verificationStatus: fromDoctorStatus(p.verificationStatus),
    verificationSource: p.verificationStatus === "VERIFIED" ? "admin_review" : null,
    verifiedAt: p.verificationStatus === "VERIFIED" ? p.verifiedAt : null,
  };
  const existing = await tx.healthcareProfessional.findFirst({
    where: { OR: [{ doctorUserId }, { jurisdiction: p.jurisdiction, licenseNumber: p.licenseNumber }] },
    select: { id: true, doctorUserId: true },
  });
  if (existing) {
    // Una matrícula ya vinculada a OTRA cuenta no se reasigna en silencio.
    if (existing.doctorUserId && existing.doctorUserId !== doctorUserId) return null;
    await tx.healthcareProfessional.update({ where: { id: existing.id }, data: { ...data, doctorUserId, licenseNumber: p.licenseNumber, jurisdiction: p.jurisdiction } });
    return existing.id;
  }
  const created = await tx.healthcareProfessional.create({
    data: { ...data, doctorUserId, licenseNumber: p.licenseNumber, jurisdiction: p.jurisdiction, source: "ADMIN" },
    select: { id: true },
  });
  return created.id;
}

export const PROFESSIONAL_STATUS_LABELS: Record<ProfessionalVerificationStatus, string> = {
  UNVERIFIED: "Matrícula sin verificar",
  VERIFIED_MANUAL: "Matrícula verificada por Vitalia",
  VERIFIED_REGISTRY: "Matrícula verificada en registro oficial",
  REJECTED: "Matrícula rechazada",
};
