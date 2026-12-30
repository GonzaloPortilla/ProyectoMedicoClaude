-- Fase 10 — Códigos LOINC CANDIDATOS para el catálogo de indicadores.
-- Sólo completa "loincCode" donde está vacío: nunca modifica nombres, sinónimos ni los
-- nombres originales de los resultados (que se conservan siempre en medical_measurements).
-- Mapeo PENDIENTE DE VALIDACIÓN por un especialista en terminología (ver INTEROPERABILITY.md §3):
-- LOINC distingue método, muestra y unidad; un mismo concepto local puede requerir varios códigos.
UPDATE "measurement_concepts" AS c SET "loincCode" = v.loinc
FROM (VALUES
  ('alp', '6768-6'), ('alt', '1742-6'), ('ast', '1920-8'), ('bilirubin_total', '1975-2'),
  ('cholesterol_hdl', '2085-9'), ('cholesterol_ldl', '13457-7'), ('cholesterol_total', '2093-3'),
  ('creatinine', '2160-0'), ('crp', '1988-5'), ('esr', '30341-2'), ('ferritin', '2276-4'),
  ('gamma_gt', '2324-2'), ('glucose', '2345-7'), ('hba1c', '4548-4'), ('hematocrit', '4544-3'),
  ('hemoglobin', '718-7'), ('iron', '2498-4'), ('platelets', '777-3'), ('potassium', '2823-3'),
  ('psa', '2857-1'), ('rbc', '789-8'), ('sodium', '2951-2'), ('t4_free', '3024-7'),
  ('triglycerides', '2571-8'), ('tsh', '3016-3'), ('urea', '3091-6'), ('uric_acid', '3084-1'),
  ('vitamin_b12', '2132-9'), ('vitamin_d', '62292-8'), ('wbc', '6690-2')
) AS v(code, loinc)
WHERE c."code" = v.code AND c."loincCode" IS NULL;
