-- DropIndex
DROP INDEX "external_references_connectorId_entityType_externalId_key";

-- CreateIndex
CREATE INDEX "external_references_connectorId_entityType_externalId_idx" ON "external_references"("connectorId", "entityType", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "external_references_connectorId_entityType_externalId_exter_key" ON "external_references"("connectorId", "entityType", "externalId", "externalVersion");

