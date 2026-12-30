-- PL/pgSQL resuelve NEW."campo" al ejecutar: cada tabla lee sólo su propia columna.
CREATE OR REPLACE FUNCTION phase9_same_patient_record() RETURNS trigger AS $$
DECLARE rid TEXT;
BEGIN
  IF TG_TABLE_NAME = 'medications' THEN
    rid := NEW."sourceRecordId";
  ELSE
    rid := NEW."recordId";
  END IF;
  IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "medical_records" r WHERE r."id" = rid AND r."patientId" = NEW."patientId") THEN
    RAISE EXCEPTION '%: el registro no pertenece al paciente', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
