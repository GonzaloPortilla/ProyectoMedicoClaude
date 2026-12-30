import "server-only";
import { createHash } from "node:crypto";
import type { buildPersonExport } from "@/server/privacy/export";

/**
 * EXPORTACIÓN FHIR R4 — EXPERIMENTAL (Fase 10).
 *
 * Mapeo mínimo de la historia de UNA persona a un Bundle `collection` para evaluar
 * interoperabilidad. NO es un servidor FHIR, no está validado contra perfiles (AR Core /
 * IPS) y no debe usarse para intercambio clínico real. Ver INTEROPERABILITY.md.
 *
 * Reglas:
 * - El nombre original del dato SIEMPRE se conserva (`code.text`); un código LOINC/SNOMED
 *   sólo se agrega cuando ya existe en el catálogo (nunca se infiere en la exportación).
 * - Cada recurso lleva su procedencia (Provenance) y la fuente declarada por Vitalia.
 */

type Person = NonNullable<Awaited<ReturnType<typeof buildPersonExport>>>["person"];
type Resource = Record<string, unknown> & { resourceType: string; id: string };

const SYS = "https://vitalia.local/fhir";
const LOINC = "http://loinc.org";
const SNOMED = "http://snomed.info/sct";
const uuid = (seed: string) => {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : undefined);
const sourceTag = (source: string) => ({ tag: [{ system: `${SYS}/data-source`, code: source }] });
const coded = (text: string, system?: string | null, code?: string | null, display?: string | null) => ({
  ...(code && system ? { coding: [{ system: system === "SNOMED_CT" ? SNOMED : system === "LOINC" ? LOINC : system, code, ...(display ? { display } : {}) }] } : {}),
  text,
});

export function toFhirBundle(person: Person, seed: string, now: Date = new Date(), filePath: (fileId: string) => string = (id) => `documentos/${id}`) {
  const resources: Resource[] = [];
  const add = (r: Resource) => (resources.push(r), `urn:uuid:${r.id}`);
  const patientRef = add({
    resourceType: "Patient",
    id: uuid(`${seed}:patient`),
    name: [{ family: person.lastName, given: [person.firstName] }],
    gender: person.sex === "FEMALE" ? "female" : person.sex === "MALE" ? "male" : person.sex === "OTHER" ? "other" : "unknown",
    ...(person.dateOfBirth ? { birthDate: day(person.dateOfBirth) } : {}),
  });
  const subject = { reference: patientRef };

  const orgRefs = new Map<string, string>();
  const orgRef = (inst: { name: string; organization?: { name: string; type: string } | null } | null | undefined) => {
    if (!inst) return undefined;
    const name = inst.organization?.name ?? inst.name;
    if (!orgRefs.has(name)) orgRefs.set(name, add({ resourceType: "Organization", id: uuid(`${seed}:org:${name}`), name, ...(inst.organization ? { type: [{ text: inst.organization.type }] } : {}) }));
    return { reference: orgRefs.get(name)!, display: name };
  };
  const pracRefs = new Map<string, string>();
  const practitionerRef = (p: { firstName: string; lastName: string; licenseNumber: string | null; jurisdiction: string | null } | null | undefined) => {
    if (!p) return undefined;
    const key = `${p.jurisdiction}:${p.licenseNumber}:${p.firstName} ${p.lastName}`;
    if (!pracRefs.has(key))
      pracRefs.set(
        key,
        add({
          resourceType: "Practitioner",
          id: uuid(`${seed}:prac:${key}`),
          name: [{ family: p.lastName, given: [p.firstName] }],
          ...(p.licenseNumber ? { identifier: [{ system: `${SYS}/license/${p.jurisdiction ?? "AR"}`, value: p.licenseNumber }] } : {}),
        }),
      );
    return { reference: pracRefs.get(key)! };
  };

  for (const a of person.allergies)
    add({
      resourceType: "AllergyIntolerance",
      id: uuid(`${seed}:allergy:${a.id}`),
      meta: sourceTag(a.source),
      patient: subject,
      code: coded(a.name, a.codeSystem, a.code, a.codeDisplay),
      ...(a.severity !== "UNKNOWN" ? { criticality: a.severity === "SEVERE" ? "high" : "low" } : {}),
      ...(a.reaction ? { reaction: [{ description: a.reaction }] } : {}),
      recordedDate: a.createdAt.toISOString(),
    });
  for (const c of person.conditions)
    add({
      resourceType: "Condition",
      id: uuid(`${seed}:condition:${c.id}`),
      meta: sourceTag(c.source),
      subject,
      code: coded(c.name, c.codeSystem, c.code, c.codeDisplay),
      clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: c.status === "ACTIVE" ? "active" : "resolved" }] },
      ...(c.diagnosedOn ? { onsetDateTime: day(c.diagnosedOn) } : {}),
    });
  for (const m of person.medications)
    add({
      resourceType: "MedicationStatement",
      id: uuid(`${seed}:med:${m.id}`),
      meta: sourceTag(m.source),
      subject,
      status: m.status === "ACTIVE" ? "active" : m.status === "SUSPENDED" ? "on-hold" : "completed",
      medicationCodeableConcept: { text: m.name },
      ...(m.startedOn || m.endedOn ? { effectivePeriod: { start: day(m.startedOn), end: day(m.endedOn) } } : {}),
      ...(m.dosage || m.frequency ? { dosage: [{ text: [m.dosage, m.frequency].filter(Boolean).join(" · ") }] } : {}),
      ...(m.reason ? { reasonCode: [{ text: m.reason }] } : {}),
    });
  for (const e of person.healthEvents.filter((x) => x.type === "APPOINTMENT" && x.date <= now))
    add({ resourceType: "Encounter", id: uuid(`${seed}:enc:${e.id}`), status: "finished", class: { code: "AMB" }, subject, period: { start: day(e.date) }, ...(e.institution ? { serviceProvider: orgRef(e.institution) } : {}), type: [{ text: e.title }] });

  for (const r of person.records) {
    const performer = r.institution ? orgRef(r.institution) : undefined;
    const author = practitionerRef(r.professional);
    const docRefs: string[] = [];
    for (const f of r.files)
      docRefs.push(
        add({
          resourceType: "DocumentReference",
          id: uuid(`${seed}:file:${f.id}`),
          meta: sourceTag(r.source),
          status: "current",
          subject,
          description: r.title,
          date: r.createdAt.toISOString(),
          ...(author ? { author: [author] } : performer ? { author: [performer] } : {}),
          content: [{ attachment: { contentType: f.mimeType, title: f.originalName, size: f.sizeBytes, hash: Buffer.from(f.sha256, "hex").toString("base64"), url: filePath(f.id) } }],
        }),
      );
    const obsRefs: string[] = [];
    for (const [i, m] of r.measurements.filter((x) => x.reviewStatus === "CONFIRMED").entries()) {
      const value = m.valueNumeric != null ? { valueQuantity: { value: Number(m.valueNumeric), ...(m.unit ? { unit: m.unit } : {}) } } : { valueString: m.valueText };
      obsRefs.push(
        add({
          resourceType: "Observation",
          id: uuid(`${seed}:obs:${r.id}:${i}`),
          meta: sourceTag("DOCUMENT"),
          status: "final",
          category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" }] }],
          code: coded(m.originalName, m.concept?.loincCode ? "LOINC" : null, m.concept?.loincCode, m.concept?.displayName),
          subject,
          effectiveDateTime: day(m.measuredOn),
          ...value,
          ...(m.refLow != null || m.refHigh != null ? { referenceRange: [{ ...(m.refLow != null ? { low: { value: Number(m.refLow) } } : {}), ...(m.refHigh != null ? { high: { value: Number(m.refHigh) } } : {}), ...(m.refText ? { text: m.refText } : {}) }] } : {}),
          ...(performer ? { performer: [performer] } : {}),
        }),
      );
    }
    let reportRef: string | null = null;
    if (obsRefs.length || r.report)
      reportRef = add({
        resourceType: "DiagnosticReport",
        id: uuid(`${seed}:report:${r.id}`),
        meta: sourceTag(r.source),
        status: r.report && r.report.versions.length > 1 ? "amended" : "final",
        code: { text: r.title },
        subject,
        effectiveDateTime: day(r.occurredOn),
        ...(author ? { performer: [author] } : performer ? { performer: [performer] } : {}),
        ...(obsRefs.length ? { result: obsRefs.map((reference) => ({ reference })) } : {}),
        ...(r.report ? { conclusion: r.report.versions.at(-1)?.content.slice(0, 5000) } : {}),
        ...(docRefs.length ? { presentedForm: [{ title: "Ver DocumentReference del mismo registro" }] } : {}),
      });
    // Procedencia del registro: quién y desde dónde.
    const targets = [...docRefs, ...obsRefs, ...(reportRef ? [reportRef] : [])];
    if (targets.length)
      add({
        resourceType: "Provenance",
        id: uuid(`${seed}:prov:${r.id}`),
        target: targets.map((reference) => ({ reference })),
        recorded: r.createdAt.toISOString(),
        agent: [{ type: { text: r.source }, who: author ?? performer ?? subject }],
        ...(r.measurements.some((m) => m.extractionMethod !== "MANUAL") ? { activity: { text: "Extracción automática revisada por el paciente" } } : {}),
      });
  }
  for (const g of person.accessGrants)
    add({
      resourceType: "Consent",
      id: uuid(`${seed}:consent:${g.startsAt.toISOString()}:${g.doctor.firstName}`),
      status: g.status === "ACTIVE" ? "active" : "inactive",
      scope: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/consentscope", code: "patient-privacy" }] },
      category: [{ text: "Acceso temporal de un profesional" }],
      patient: subject,
      provision: { period: { start: g.startsAt.toISOString(), ...(g.expiresAt ? { end: g.expiresAt.toISOString() } : {}) }, actor: [{ role: { text: "Profesional autorizado" }, reference: { display: `${g.doctor.firstName} ${g.doctor.lastName}` } }] },
    });

  return {
    resourceType: "Bundle",
    id: uuid(`${seed}:bundle:${now.toISOString()}`),
    meta: { tag: [{ system: `${SYS}/status`, code: "experimental", display: "Exportación experimental, no validada" }] },
    type: "collection",
    timestamp: now.toISOString(),
    entry: resources.map((resource) => ({ fullUrl: `urn:uuid:${resource.id}`, resource })),
  };
}
