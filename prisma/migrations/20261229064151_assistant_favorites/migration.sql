-- CreateEnum
CREATE TYPE "FavoriteTarget" AS ENUM ('RECORD', 'SURGERY', 'HOSPITALIZATION', 'VACCINATION');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'ASSISTANT_QUERIED';
ALTER TYPE "AuditAction" ADD VALUE 'CONSULTATION_SUMMARY_GENERATED';
ALTER TYPE "AuditAction" ADD VALUE 'RECORDS_COMPARED';
ALTER TYPE "AuditAction" ADD VALUE 'FAVORITE_CHANGED';

-- CreateTable
CREATE TABLE "favorites" (
    "id" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "targetType" "FavoriteTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "favorites_patientId_createdAt_idx" ON "favorites"("patientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "favorites_patientId_targetType_targetId_key" ON "favorites"("patientId", "targetType", "targetId");

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "patient_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Al borrar un registro o un dato de "Mi salud", su marca de destacado deja de tener sentido.
-- (targetId es polimórfico, sin clave foránea: se limpia con triggers.)
CREATE OR REPLACE FUNCTION favorites_cleanup() RETURNS trigger AS $$
BEGIN
  DELETE FROM "favorites" WHERE "targetId" = OLD."id" AND "targetType" = TG_ARGV[0]::"FavoriteTarget";
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER medical_records_favorites_cleanup AFTER DELETE ON "medical_records" FOR EACH ROW EXECUTE FUNCTION favorites_cleanup('RECORD');
CREATE TRIGGER surgeries_favorites_cleanup AFTER DELETE ON "surgeries" FOR EACH ROW EXECUTE FUNCTION favorites_cleanup('SURGERY');
CREATE TRIGGER hospitalizations_favorites_cleanup AFTER DELETE ON "hospitalizations" FOR EACH ROW EXECUTE FUNCTION favorites_cleanup('HOSPITALIZATION');
CREATE TRIGGER vaccinations_favorites_cleanup AFTER DELETE ON "vaccinations" FOR EACH ROW EXECUTE FUNCTION favorites_cleanup('VACCINATION');
