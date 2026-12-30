-- CreateEnum
CREATE TYPE "CaregiverRelationship" AS ENUM ('PARENT', 'LEGAL_GUARDIAN', 'CHILD', 'CAREGIVER', 'OTHER');

-- CreateEnum
CREATE TYPE "CaregiverLinkStatus" AS ENUM ('PENDING', 'VERIFIED', 'ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "LinkVerificationMethod" AS ENUM ('ADMIN_REVIEW', 'SUBJECT_CONSENT');

-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('HOSPITAL', 'CLINIC', 'LABORATORY', 'DIAGNOSTIC_CENTER', 'MEDICAL_OFFICE', 'PHARMACY', 'OTHER');

-- CreateEnum
CREATE TYPE "CatalogSource" AS ENUM ('SEED', 'ADMIN', 'CONNECTOR');

-- CreateEnum
CREATE TYPE "ProfessionalVerificationStatus" AS ENUM ('UNVERIFIED', 'VERIFIED_MANUAL', 'VERIFIED_REGISTRY', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'PERSON_CREATED';
ALTER TYPE "AuditAction" ADD VALUE 'CAREGIVER_LINK_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE 'CAREGIVER_LINK_VERIFIED';
ALTER TYPE "AuditAction" ADD VALUE 'CAREGIVER_LINK_ACTIVATED';
ALTER TYPE "AuditAction" ADD VALUE 'CAREGIVER_LINK_REVOKED';
ALTER TYPE "AuditAction" ADD VALUE 'ACTIVE_PERSON_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'ACCOUNT_DELETION_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE 'ACCOUNT_DELETION_CANCELLED';
ALTER TYPE "AuditAction" ADD VALUE 'ACCOUNT_DELETED';
ALTER TYPE "AuditAction" ADD VALUE 'EXTERNAL_DATA_IMPORTED';
ALTER TYPE "AuditAction" ADD VALUE 'ORGANIZATION_CHANGED';

-- AlterEnum
ALTER TYPE "UserStatus" ADD VALUE 'DELETED';

-- AlterTable
ALTER TABLE "allergies" ADD COLUMN     "code" TEXT,
ADD COLUMN     "codeDisplay" TEXT,
ADD COLUMN     "codeSystem" TEXT;

-- AlterTable
ALTER TABLE "conditions" ADD COLUMN     "code" TEXT,
ADD COLUMN     "codeDisplay" TEXT,
ADD COLUMN     "codeSystem" TEXT;

-- AlterTable
ALTER TABLE "family_history" ADD COLUMN     "code" TEXT,
ADD COLUMN     "codeDisplay" TEXT,
ADD COLUMN     "codeSystem" TEXT;

-- AlterTable
ALTER TABLE "health_events" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "professionalId" TEXT,
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'PATIENT';

-- AlterTable
ALTER TABLE "institutions" ADD COLUMN     "organizationId" TEXT,
ADD COLUMN     "type" "OrganizationType";

-- AlterTable
ALTER TABLE "medical_records" ADD COLUMN     "professionalId" TEXT;

-- AlterTable
ALTER TABLE "medical_reports" ADD COLUMN     "professionalId" TEXT;

-- AlterTable
ALTER TABLE "medications" ADD COLUMN     "professionalId" TEXT;

-- AlterTable
ALTER TABLE "patient_profiles" ADD COLUMN     "createdByUserId" TEXT,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "firstName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "lastName" TEXT NOT NULL DEFAULT '',
ALTER COLUMN "userId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "activePatientId" TEXT;

-- AlterTable
ALTER TABLE "surgeries" ADD COLUMN     "code" TEXT,
ADD COLUMN     "codeDisplay" TEXT,
ADD COLUMN     "codeSystem" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletionRequestedAt" TIMESTAMP(3),
ADD COLUMN     "deletionScheduledFor" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "caregiver_links" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "accountUserId" TEXT NOT NULL,
    "relationship" "CaregiverRelationship" NOT NULL,
    "status" "CaregiverLinkStatus" NOT NULL DEFAULT 'PENDING',
    "canView" BOOLEAN NOT NULL DEFAULT true,
    "canEdit" BOOLEAN NOT NULL DEFAULT false,
    "canShare" BOOLEAN NOT NULL DEFAULT false,
    "canManage" BOOLEAN NOT NULL DEFAULT false,
    "evidenceType" TEXT,
    "note" TEXT,
    "requestedById" TEXT,
    "verificationMethod" "LinkVerificationMethod",
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "caregiver_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "healthcare_organizations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "type" "OrganizationType" NOT NULL,
    "taxId" TEXT,
    "address" TEXT,
    "city" TEXT,
    "province" TEXT,
    "phone" TEXT,
    "website" TEXT,
    "externalIds" JSONB,
    "source" "CatalogSource" NOT NULL DEFAULT 'ADMIN',
    "verifiedAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "healthcare_organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "healthcare_professionals" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "licenseNumber" TEXT,
    "jurisdiction" TEXT,
    "specialty" TEXT,
    "organizationId" TEXT,
    "doctorUserId" TEXT,
    "verificationStatus" "ProfessionalVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verificationSource" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "registryCheckedAt" TIMESTAMP(3),
    "source" "CatalogSource" NOT NULL DEFAULT 'ADMIN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "healthcare_professionals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_references" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "connectorId" TEXT NOT NULL,
    "organizationId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "externalVersion" TEXT,
    "sourceRecordId" TEXT,
    "contentHash" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedFromSourceAt" TIMESTAMP(3),

    CONSTRAINT "external_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "caregiver_links_accountUserId_status_idx" ON "caregiver_links"("accountUserId", "status");

-- CreateIndex
CREATE INDEX "caregiver_links_patientId_status_idx" ON "caregiver_links"("patientId", "status");

-- CreateIndex
CREATE INDEX "caregiver_links_status_createdAt_idx" ON "caregiver_links"("status", "createdAt");

-- CreateIndex
CREATE INDEX "healthcare_organizations_normalizedName_idx" ON "healthcare_organizations"("normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "healthcare_professionals_doctorUserId_key" ON "healthcare_professionals"("doctorUserId");

-- CreateIndex
CREATE INDEX "healthcare_professionals_normalizedName_idx" ON "healthcare_professionals"("normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "healthcare_professionals_jurisdiction_licenseNumber_key" ON "healthcare_professionals"("jurisdiction", "licenseNumber");

-- CreateIndex
CREATE INDEX "external_references_patientId_idx" ON "external_references"("patientId");

-- CreateIndex
CREATE INDEX "external_references_entityType_entityId_idx" ON "external_references"("entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "external_references_connectorId_entityType_externalId_key" ON "external_references"("connectorId", "entityType", "externalId");

-- AddForeignKey
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "healthcare_organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medications" ADD CONSTRAINT "medications_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "healthcare_professionals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medical_records" ADD CONSTRAINT "medical_records_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "healthcare_professionals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medical_reports" ADD CONSTRAINT "medical_reports_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "healthcare_professionals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_events" ADD CONSTRAINT "health_events_professionalId_fkey" FOREIGN KEY ("professionalId") REFERENCES "healthcare_professionals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "health_events" ADD CONSTRAINT "health_events_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "caregiver_links" ADD CONSTRAINT "caregiver_links_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "caregiver_links" ADD CONSTRAINT "caregiver_links_accountUserId_fkey" FOREIGN KEY ("accountUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "caregiver_links" ADD CONSTRAINT "caregiver_links_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "healthcare_professionals" ADD CONSTRAINT "healthcare_professionals_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "healthcare_organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "healthcare_professionals" ADD CONSTRAINT "healthcare_professionals_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_references" ADD CONSTRAINT "external_references_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "healthcare_organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ── Datos existentes ─────────────────────────────────────────────────────────
-- Cada perfil de titular toma el nombre de su cuenta (se mantiene sincronizado desde la app).
UPDATE "patient_profiles" p SET "firstName" = u."firstName", "lastName" = u."lastName"
FROM "users" u WHERE u."id" = p."userId";

-- Un mismo responsable no puede tener dos vínculos vigentes con la misma persona
-- (los revocados se conservan como historia y permiten volver a pedirlo).
CREATE UNIQUE INDEX "caregiver_links_one_open_per_pair" ON "caregiver_links" ("patientId", "accountUserId") WHERE "status" <> 'REVOKED';

-- Un vínculo ACTIVE / VERIFIED siempre tiene quién y cómo lo verificó.
ALTER TABLE "caregiver_links" ADD CONSTRAINT "caregiver_links_verified_has_method"
  CHECK ("status" IN ('PENDING', 'REVOKED') OR ("verificationMethod" IS NOT NULL AND "verifiedAt" IS NOT NULL));
