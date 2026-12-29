-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'SHARE_LINK_CREATED';
ALTER TYPE "AuditAction" ADD VALUE 'SHARE_LINK_OPENED';
ALTER TYPE "AuditAction" ADD VALUE 'SHARE_LINK_PIN_FAILED';
ALTER TYPE "AuditAction" ADD VALUE 'SHARE_LINK_LOCKED';
ALTER TYPE "AuditAction" ADD VALUE 'SHARE_LINK_REVOKED';
ALTER TYPE "AuditAction" ADD VALUE 'EMERGENCY_QR_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE 'EMERGENCY_PROFILE_VIEWED';

-- AlterEnum
ALTER TYPE "AuditActorType" ADD VALUE 'GUEST';

-- AlterTable
ALTER TABLE "emergency_profiles" ADD COLUMN     "qrEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "qrEnabledAt" TIMESTAMP(3),
ADD COLUMN     "qrTokenEnc" TEXT,
ADD COLUMN     "qrTokenHash" TEXT,
ADD COLUMN     "qrVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "showIdentity" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "share_links" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "createdById" TEXT,
    "label" TEXT,
    "tokenHash" TEXT NOT NULL,
    "tokenEnc" TEXT NOT NULL,
    "pinHash" TEXT,
    "pinFailedCount" INTEGER NOT NULL DEFAULT 0,
    "pinTotalFails" INTEGER NOT NULL DEFAULT 0,
    "pinLockedUntil" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "openCount" INTEGER NOT NULL DEFAULT 0,
    "lastOpenedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "share_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "share_link_resources" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "resourceType" "AccessResourceType" NOT NULL,
    "resourceKey" TEXT NOT NULL,

    CONSTRAINT "share_link_resources_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "share_links_tokenHash_key" ON "share_links"("tokenHash");

-- CreateIndex
CREATE INDEX "share_links_patientId_createdAt_idx" ON "share_links"("patientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "share_link_resources_linkId_resourceType_resourceKey_key" ON "share_link_resources"("linkId", "resourceType", "resourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "emergency_profiles_qrTokenHash_key" ON "emergency_profiles"("qrTokenHash");

-- AddForeignKey
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "share_link_resources" ADD CONSTRAINT "share_link_resources_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "share_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

