import "server-only";
import { MEDICATION_STATUS_LABELS, medicationDetail, medicationDose } from "@/features/medications/format";
import { db } from "@/server/db";
import { viewableCategories, viewableSections, type DoctorAccess } from "@/server/access/policy";
import { normalizeText } from "@/lib/text";

/**
 * CORPUS DEL ASISTENTE — única puerta de lectura para el buscador, "Preguntale a tu
 * historial", los resúmenes y la comparación.
 *
 * Arma, en el servidor y ANTES de cualquier búsqueda o llamada a un modelo de lenguaje, la
 * lista de datos que quien pregunta puede ver:
 *  - el paciente: todos sus datos (mediciones sólo confirmadas);
 *  - un médico: sólo las categorías y secciones con permiso VIEW de su acceso vigente.
 *    Lo no autorizado no se consulta: nunca llega al buscador, a la respuesta ni al modelo.
 * Nunca incluye datos de identificación (documento, teléfono, contactos).
 */

export type AssistantScope =
  | { viewer: "patient"; patientId: string }
  | { viewer: "doctor"; patientId: string; access: DoctorAccess };

export type CorpusKind = "record" | "report" | "measurement" | "medication" | "condition" | "allergy" | "surgery" | "hospitalization" | "vaccination" | "family";

export type CorpusItem = {
  /** Identificador estable y opaco: "<tipo>:<id>". */
  id: string;
  kind: CorpusKind;
  title: string;
  date: Date | null;
  categorySlug: string | null;
  categoryName: string | null;
  specialty: string | null;
  institution: string | null;
  professional: string | null;
  /** Detalle breve legible (valor, dosis, reacción, descripción). */
  detail: string | null;
  /** Texto normalizado (minúsculas, sin acentos) sobre el que se busca. */
  text: string;
  href: string | null;
  /** Medición: registro de origen, clave del indicador, valor y referencia. */
  recordId?: string;
  conceptKey?: string;
  value?: string;
  unit?: string | null;
  reference?: string | null;
  /** Medicación / condición. */
  startedOn?: Date | null;
  endedOn?: Date | null;
  status?: string | null;
  fileCount?: number;
  /** Quién aportó el dato: el paciente, un profesional, o extraído de un documento y confirmado. */
  origin: "patient" | "professional" | "extracted" | "system" | "institution";
};

const originOf = (source: string): CorpusItem["origin"] =>
  source === "DOCTOR" ? "professional" : source === "SYSTEM" ? "system" : source === "DOCUMENT" ? "extracted" : source === "INSTITUTION" ? "institution" : "patient";

const HEALTH_CATEGORY = { surgery: "cirugias", hospitalization: "internaciones", vaccination: "vacunas" } as const;

/** Permisos efectivos del alcance: `null` = sin restricción (el propio paciente). */
export function scopePermissions(scope: AssistantScope) {
  if (scope.viewer === "patient") return { categories: null, sections: null };
  return { categories: new Set(viewableCategories(scope.access)), sections: new Set(viewableSections(scope.access)) };
}

function hrefs(scope: AssistantScope) {
  if (scope.viewer === "patient") {
    return { record: (id: string) => `/patient/documents/${id}`, health: (anchor: string) => (anchor === "medication" ? "/patient/medications" : `/patient/health#${anchor}`) };
  }
  const base = `/doctor/patients/${scope.patientId}`;
  return { record: (id: string) => `${base}/records/${id}`, health: () => base };
}

const fmtRef = (low: { toNumber(): number } | null, high: { toNumber(): number } | null, unit: string | null, text: string | null) => {
  const u = unit ? ` ${unit}` : "";
  const n = (d: { toNumber(): number }) => String(d.toNumber()).replace(".", ",");
  if (low && high) return `${n(low)} – ${n(high)}${u}`;
  if (high) return `< ${n(high)}${u}`;
  if (low) return `> ${n(low)}${u}`;
  return text;
};

export async function loadCorpus(scope: AssistantScope): Promise<CorpusItem[]> {
  const { patientId } = scope;
  const perms = scopePermissions(scope);
  const link = hrefs(scope);
  const allowedCats = perms.categories ? [...perms.categories] : null;
  const canSection = (key: string) => !perms.sections || perms.sections.has(key);
  const canCategory = (slug: string) => !perms.categories || perms.categories.has(slug);
  // Un médico sin ninguna categoría no consulta registros ni mediciones.
  const recordWhere = allowedCats ? { patientId, category: { slug: { in: allowedCats } } } : { patientId };
  const noRecords = allowedCats !== null && allowedCats.length === 0;

  const [records, measurements, medications, conditions, allergies, surgeries, hospitalizations, vaccinations, family] = await Promise.all([
    noRecords
      ? []
      : db.medicalRecord.findMany({
          where: recordWhere,
          orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }],
          take: 800,
          select: {
            id: true,
            title: true,
            occurredOn: true,
            specialty: true,
            professionalName: true,
            description: true,
            tags: true,
            searchText: true,
            source: true,
            category: { select: { slug: true, name: true } },
            institution: { select: { name: true } },
            _count: { select: { files: true } },
            report: { select: { authorName: true, specialty: true, versions: { orderBy: { version: "desc" }, take: 1, select: { title: true, content: true } } } },
          },
        }),
    noRecords
      ? []
      : db.medicalMeasurement.findMany({
          // Sólo resultados confirmados: lo pendiente o descartado no es definitivo.
          where: { patientId, reviewStatus: "CONFIRMED", ...(allowedCats ? { record: { category: { slug: { in: allowedCats } } } } : {}) },
          orderBy: [{ measuredOn: "desc" }, { createdAt: "desc" }],
          take: 3000,
          select: {
            id: true,
            originalName: true,
            normalizedKey: true,
            valueText: true,
            unit: true,
            refLow: true,
            refHigh: true,
            refText: true,
            measuredOn: true,
            concept: { select: { displayName: true, aliases: true } },
            institution: { select: { name: true } },
            record: { select: { id: true, title: true, category: { select: { slug: true, name: true } }, institution: { select: { name: true } } } },
          },
        }),
    canSection("MEDICATIONS") ? db.medication.findMany({ where: { patientId }, orderBy: { createdAt: "desc" }, include: { institution: { select: { name: true } } } }) : [],
    canSection("CONDITIONS") ? db.condition.findMany({ where: { patientId }, orderBy: { createdAt: "desc" } }) : [],
    canSection("ALLERGIES") ? db.allergy.findMany({ where: { patientId }, orderBy: { createdAt: "desc" } }) : [],
    canCategory(HEALTH_CATEGORY.surgery) ? db.surgery.findMany({ where: { patientId }, include: { institution: { select: { name: true } } } }) : [],
    canCategory(HEALTH_CATEGORY.hospitalization) ? db.hospitalization.findMany({ where: { patientId }, include: { institution: { select: { name: true } } } }) : [],
    canCategory(HEALTH_CATEGORY.vaccination) ? db.vaccination.findMany({ where: { patientId } }) : [],
    canSection("FAMILY_HISTORY") ? db.familyHistory.findMany({ where: { patientId } }) : [],
  ]);

  const items: CorpusItem[] = [];

  // Los resultados confirmados también describen a su estudio: "estudios de tiroides" encuentra
  // el análisis que tiene TSH aunque su título no lo diga.
  const resultsByRecord = new Map<string, string[]>();
  for (const m of measurements) {
    const list = resultsByRecord.get(m.record.id) ?? [];
    list.push(m.originalName, m.concept?.displayName ?? "", ...(m.concept?.aliases ?? []));
    resultsByRecord.set(m.record.id, list);
  }

  for (const r of records) {
    const current = r.report?.versions[0];
    const professional = r.report?.authorName ?? r.professionalName;
    const title = current?.title ?? r.title;
    items.push({
      id: `record:${r.id}`,
      kind: r.report ? "report" : "record",
      title,
      date: r.occurredOn,
      categorySlug: r.category.slug,
      categoryName: r.category.name,
      specialty: r.report?.specialty ?? r.specialty,
      institution: r.institution?.name ?? null,
      professional,
      detail: (current?.content ?? r.description)?.slice(0, 400) ?? null,
      // searchText ya incluye título, categoría, institución, etiquetas y el texto extraído del documento.
      text: normalizeText([r.searchText, title, professional, r.report ? "informe" : "", current?.content?.slice(0, 2000), ...(resultsByRecord.get(r.id) ?? [])].filter(Boolean).join(" ")),
      href: link.record(r.id),
      fileCount: r._count.files,
      origin: r.report ? "professional" : originOf(r.source),
    });
  }

  for (const m of measurements) {
    const name = m.concept?.displayName ?? m.originalName;
    items.push({
      id: `measurement:${m.id}`,
      kind: "measurement",
      title: name,
      date: m.measuredOn,
      categorySlug: m.record.category.slug,
      categoryName: m.record.category.name,
      specialty: null,
      institution: m.institution?.name ?? m.record.institution?.name ?? null,
      professional: null,
      detail: `${m.valueText}${m.unit ? ` ${m.unit}` : ""}`,
      text: normalizeText([name, m.originalName, ...(m.concept?.aliases ?? []), "resultado valor laboratorio", m.record.title].join(" ")),
      href: link.record(m.record.id),
      recordId: m.record.id,
      conceptKey: m.normalizedKey,
      value: m.valueText,
      unit: m.unit,
      reference: fmtRef(m.refLow, m.refHigh, m.unit, m.refText),
      origin: "extracted",
    });
  }

  for (const x of medications) {
    items.push({
      id: `medication:${x.id}`,
      kind: "medication",
      title: x.name,
      date: x.startedOn ?? x.createdAt,
      categorySlug: null,
      categoryName: "Medicación",
      specialty: null,
      institution: x.institution?.name ?? null,
      professional: x.professionalName,
      // Sólo lo registrado (el documento fuente no se expone: puede ser de una categoría no autorizada).
      detail: [medicationDetail(x), x.notes].filter(Boolean).join(" · ") || null,
      text: normalizeText(`${x.name} ${x.activeIngredient ?? ""} ${medicationDose(x) ?? ""} ${x.frequency ?? ""} ${x.reason ?? ""} ${x.notes ?? ""} ${MEDICATION_STATUS_LABELS[x.status]} medicacion medicamento remedio`),
      href: link.health("medication"),
      startedOn: x.startedOn,
      endedOn: x.endedOn,
      status: x.status,
      origin: originOf(x.source),
    });
  }
  for (const x of conditions) {
    items.push({
      id: `condition:${x.id}`,
      kind: "condition",
      title: x.name,
      date: x.diagnosedOn,
      categorySlug: null,
      categoryName: "Antecedentes personales",
      specialty: null,
      institution: null,
      professional: null,
      detail: [x.status === "ACTIVE" ? "Activa" : "Resuelta", x.notes].filter(Boolean).join(" · "),
      text: normalizeText(`${x.name} ${x.notes ?? ""} antecedente condicion`),
      href: link.health("condition"),
      status: x.status,
      origin: originOf(x.source),
    });
  }
  for (const x of allergies) {
    items.push({
      id: `allergy:${x.id}`,
      kind: "allergy",
      title: x.name,
      date: null,
      categorySlug: null,
      categoryName: "Alergias",
      specialty: null,
      institution: null,
      professional: null,
      detail: x.reaction,
      text: normalizeText(`${x.name} ${x.reaction ?? ""} alergia alergico`),
      href: link.health("allergy"),
      status: x.severity,
      origin: originOf(x.source),
    });
  }
  for (const x of surgeries) {
    items.push({
      id: `surgery:${x.id}`,
      kind: "surgery",
      title: x.name,
      date: x.performedOn,
      categorySlug: HEALTH_CATEGORY.surgery,
      categoryName: "Cirugías",
      specialty: null,
      institution: x.institution?.name ?? null,
      professional: null,
      detail: x.notes,
      text: normalizeText(`${x.name} ${x.notes ?? ""} ${x.institution?.name ?? ""} cirugia operacion`),
      href: link.health("surgery"),
      origin: originOf(x.source),
    });
  }
  for (const x of hospitalizations) {
    items.push({
      id: `hospitalization:${x.id}`,
      kind: "hospitalization",
      title: `Internación: ${x.reason}`,
      date: x.admittedOn,
      categorySlug: HEALTH_CATEGORY.hospitalization,
      categoryName: "Internaciones",
      specialty: null,
      institution: x.institution?.name ?? null,
      professional: null,
      detail: x.notes,
      text: normalizeText(`${x.reason} ${x.notes ?? ""} ${x.institution?.name ?? ""} internacion`),
      href: link.health("hospitalization"),
      origin: originOf(x.source),
    });
  }
  for (const x of vaccinations) {
    items.push({
      id: `vaccination:${x.id}`,
      kind: "vaccination",
      title: x.dose ? `${x.name} (${x.dose})` : x.name,
      date: x.administeredOn,
      categorySlug: HEALTH_CATEGORY.vaccination,
      categoryName: "Vacunas",
      specialty: null,
      institution: null,
      professional: null,
      detail: x.notes,
      text: normalizeText(`${x.name} ${x.dose ?? ""} vacuna vacunacion`),
      href: link.health("vaccination"),
      origin: originOf(x.source),
    });
  }
  for (const x of family) {
    items.push({
      id: `family:${x.id}`,
      kind: "family",
      title: `${x.condition} (${x.relationship})`,
      date: null,
      categorySlug: null,
      categoryName: "Antecedentes familiares",
      specialty: null,
      institution: null,
      professional: null,
      detail: x.notes,
      text: normalizeText(`${x.condition} ${x.relationship} ${x.notes ?? ""} antecedente familiar familia`),
      href: link.health("familyHistory"),
      origin: originOf(x.source),
    });
  }

  return items;
}
