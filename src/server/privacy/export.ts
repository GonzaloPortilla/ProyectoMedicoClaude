import "server-only";
import { db } from "@/server/db";

/**
 * PORTABILIDAD — "Tus datos son tuyos" (Fases 4 y 10).
 *
 * - `buildPersonExport(patientId)`: toda la información de salud de UNA persona (la propia o
 *   una persona a cargo), estructurada, con procedencia y códigos (LOINC/SNOMED cuando existen).
 * - `buildPersonalDataExport(userId, patientId?)`: la cuenta + la persona.
 *
 * Nunca incluye hashes de contraseña, tokens, secretos MFA, claves de almacenamiento, PIN,
 * ni emails de terceros. Los archivos originales van en el ZIP (ver portability/package.ts).
 */

export const PERSON_SELECT = {
      id: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      sex: true,
      documentId: true,
      phone: true,
      province: true,
      city: true,
      healthProfile: { select: { bloodType: true, heightCm: true, weightKg: true, updatedAt: true } },
      emergencyContacts: { select: { name: true, relationship: true, phone: true } },
      allergies: { select: { id: true, name: true, severity: true, reaction: true, source: true, codeSystem: true, code: true, codeDisplay: true, createdAt: true } },
      conditions: { select: { id: true, name: true, status: true, diagnosedOn: true, notes: true, source: true, codeSystem: true, code: true, codeDisplay: true, createdAt: true } },
      medications: {
        select: { id: true, name: true, activeIngredient: true, dosage: true, doseAmount: true, doseUnit: true, frequency: true, scheduleTimes: true, startedOn: true, endedOn: true, status: true, professionalName: true, reason: true, notes: true, source: true, createdAt: true, institution: { select: { name: true } }, sourceRecord: { select: { title: true, occurredOn: true } } },
      },
      reminders: { select: { type: true, title: true, enabled: true, frequency: true, timeOfDay: true, daysOfWeek: true, dayOfMonth: true, startDate: true, endDate: true, createdAt: true } },
      healthEvents: { select: { id: true, type: true, title: true, date: true, time: true, precision: true, professionalName: true, notes: true, createdAt: true, institution: { select: { name: true } } } },
      personalMetrics: { select: { type: true, value: true, value2: true, unit: true, measuredAt: true, note: true, source: true, createdAt: true } },
      importBatches: { select: { createdAt: true, totalFiles: true, items: { select: { originalName: true, status: true, errorMessage: true } } } },
      surgeries: { select: { name: true, performedOn: true, notes: true, source: true, codeSystem: true, code: true, codeDisplay: true, institution: { select: { name: true } } } },
      hospitalizations: { select: { reason: true, admittedOn: true, dischargedOn: true, notes: true, source: true, institution: { select: { name: true } } } },
      vaccinations: { select: { name: true, dose: true, administeredOn: true, notes: true, source: true } },
      familyHistory: { select: { relationship: true, condition: true, notes: true, source: true, codeSystem: true, code: true, codeDisplay: true } },
      records: {
        orderBy: { occurredOn: "desc" },
        select: {
          id: true,
          title: true,
          occurredOn: true,
          specialty: true,
          professionalName: true,
          description: true,
          tags: true,
          source: true,
          createdAt: true,
          category: { select: { name: true } },
          institution: { select: { name: true, type: true, organization: { select: { name: true, type: true, city: true } } } },
          professional: { select: { firstName: true, lastName: true, licenseNumber: true, jurisdiction: true, specialty: true, verificationStatus: true } },
          files: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, sha256: true, originalSha256: true, createdAt: true } },
          // Fase 6: información extraída (aparte del original) y resultados con su procedencia.
          extractions: { select: { status: true, method: true, provider: true, pageCount: true, text: true, createdAt: true, finishedAt: true } },
          measurements: {
            orderBy: { measuredOn: "asc" },
            select: {
              originalName: true,
              concept: { select: { code: true, displayName: true, loincCode: true } },
              valueText: true,
              unit: true,
              refText: true,
              documentFlag: true,
              measuredOn: true,
              extractionMethod: true,
              confidence: true,
              reviewStatus: true,
              valueNumeric: true,
              refLow: true,
              refHigh: true,
              confirmedAt: true,
              editedAt: true,
            },
          },
          report: { select: { authorName: true, licenseNumber: true, licenseJurisdiction: true, specialty: true, versions: { orderBy: { version: "asc" }, select: { version: true, title: true, content: true, changeReason: true, createdAt: true } } } },
        },
      },
      // Fase 8: accesos temporales para profesionales externos (sin tokens ni PIN).
      shareLinks: { select: { label: true, createdAt: true, expiresAt: true, revokedAt: true, revokedReason: true, openCount: true, lastOpenedAt: true, resources: { select: { resourceType: true, resourceKey: true } } } },
      emergencyProfile: { select: { showIdentity: true, showBloodType: true, showAllergies: true, showConditions: true, showMedications: true, showEmergencyContacts: true, additionalNotes: true, qrEnabled: true, qrEnabledAt: true } },
      // Fase 10: responsables (sin emails) y referencias a sistemas externos.
      caregiverLinks: { select: { relationship: true, status: true, canView: true, canEdit: true, canShare: true, canManage: true, verificationMethod: true, verifiedAt: true, activatedAt: true, revokedAt: true, createdAt: true, account: { select: { firstName: true, lastName: true } } } },
      externalReferences: { select: { connectorId: true, entityType: true, externalId: true, externalVersion: true, importedAt: true, lastSeenAt: true, organization: { select: { name: true } } } },
      accessGrants: {
        select: {
          status: true,
          startsAt: true,
          expiresAt: true,
          revokedAt: true,
          doctor: { select: { firstName: true, lastName: true, doctorProfile: { select: { specialty: true, licenseNumber: true } } } },
          permissions: { select: { resourceType: true, resourceKey: true, action: true } },
        },
      },
} as const;

/** Exportación de la información de salud de una persona. El patientId SIEMPRE viene de la sesión. */
export async function buildPersonExport(patientId: string) {
  const person = await db.patientProfile.findUnique({ where: { id: patientId }, select: PERSON_SELECT });
  if (!person) return null;
  const activity = await db.auditEvent.findMany({
    where: { subjectPatientId: patientId },
    orderBy: { seq: "desc" },
    take: 2000,
    select: { createdAt: true, action: true, outcome: true, actorType: true, resourceType: true, metadata: true },
  });
  const { id: _id, ...data } = person;
  void _id;
  return { person: data, activity };
}

export async function buildPersonalDataExport(userId: string, patientId?: string | null) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      firstName: true,
      lastName: true,
      email: true,
      emailVerifiedAt: true,
      createdAt: true,
      lastLoginAt: true,
      mfaEnabledAt: true,
      roles: { select: { role: true, grantedAt: true } },
      doctorProfile: { select: { specialty: true, licenseNumber: true, jurisdiction: true, verificationStatus: true, verifiedAt: true, verifications: { select: { status: true, note: true, createdAt: true } } } },
    },
  });
  const ownPatientId = patientId === undefined ? ((await db.patientProfile.findUnique({ where: { userId }, select: { id: true } }))?.id ?? null) : patientId;
  const person = ownPatientId ? await buildPersonExport(ownPatientId) : null;
  // Actividad de la cuenta (como actor) + la de la persona exportada.
  const accountActivity = await db.auditEvent.findMany({
    where: { actorUserId: userId },
    orderBy: { seq: "desc" },
    take: 2000,
    select: { createdAt: true, action: true, outcome: true, actorType: true, resourceType: true, metadata: true },
  });
  return {
    exportedAt: new Date().toISOString(),
    format: "vitalia-personal-data-export/v2",
    principle: "Tus datos son tuyos: este archivo contiene toda tu información en un formato abierto (JSON).",
    account: user,
    patient: person?.person ?? null,
    activity: person ? person.activity : accountActivity,
    accountActivity,
  };
}
