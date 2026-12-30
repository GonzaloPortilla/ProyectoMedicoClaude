import "server-only";
import { MEDICATION_STATUS_LABELS } from "@/features/medications/format";
import { db } from "@/server/db";
import { loadCorpus, type AssistantScope, type CorpusItem } from "@/server/assistant/corpus";
import { toSourceRef, type SourceRef } from "@/server/assistant/assistant";

/**
 * "Preparar consulta": resumen ordenado del historial para llevar a un turno médico.
 *
 * Se arma de forma DETERMINÍSTICA con los datos del propio paciente (sin modelos de lenguaje):
 * sólo selecciona, ordena y cita. No interpreta ni agrega información.
 */

export const SUMMARY_SECTIONS = [
  { key: "conditions", label: "Antecedentes" },
  { key: "medications", label: "Medicación" },
  { key: "allergies", label: "Alergias" },
  { key: "studies", label: "Estudios" },
  { key: "labs", label: "Laboratorio" },
  { key: "reports", label: "Informes" },
] as const;
export type SummarySectionKey = (typeof SUMMARY_SECTIONS)[number]["key"];

export const SUMMARY_PERIODS = [
  { value: "6m", label: "Últimos 6 meses", months: 6 },
  { value: "1y", label: "Último año", months: 12 },
  { value: "2y", label: "Últimos 2 años", months: 24 },
  { value: "5y", label: "Últimos 5 años", months: 60 },
  { value: "all", label: "Todo el historial", months: null },
] as const;
export type SummaryPeriod = (typeof SUMMARY_PERIODS)[number]["value"];

export const SUMMARY_DISCLAIMER =
  "Este resumen fue generado automáticamente a partir de la información almacenada en la cuenta y no sustituye la evaluación de un profesional.";

/** Indicadores de laboratorio que se priorizan según la especialidad (el resto, si es "general"). */
const SPECIALTY_CONCEPTS: Record<string, string[]> = {
  cardiologia: ["cholesterol_total", "cholesterol_ldl", "cholesterol_hdl", "triglycerides", "glucose", "hba1c", "creatinine", "potassium", "sodium"],
  endocrinologia: ["glucose", "hba1c", "tsh", "t4_free", "cholesterol_total", "cholesterol_ldl", "cholesterol_hdl", "triglycerides", "vitamin_d"],
  urologia: ["psa", "creatinine", "urea"],
  gastroenterologia: ["ast", "alt", "gamma_gt", "alp", "bilirubin_total", "hemoglobin", "iron", "ferritin"],
  "clinica-medica": [],
};

export type SummaryOptions = { specialty: string; period: SummaryPeriod; include: SummarySectionKey[] };

export type SummaryLine = { text: string; detail: string | null; date: string | null; source: SourceRef | null; origin: string };
export type SummarySection = { key: string; title: string; lines: SummaryLine[]; empty: string; note?: string };

/** De dónde viene cada dato: lo declarado por el paciente no es lo mismo que lo profesional. */
export const ORIGIN_LABELS: Record<CorpusItem["origin"], string> = {
  patient: "Declarado por el paciente",
  professional: "Cargado por un profesional",
  extracted: "Extraído de un documento y confirmado por el paciente",
  system: "Generado por el sistema",
  institution: "Importado de institución",
};

export type ConsultationSummary = {
  title: string;
  patientName: string;
  age: number | null;
  specialtyName: string;
  periodLabel: string;
  generatedAt: string;
  sections: SummarySection[];
  documents: SourceRef[];
  disclaimer: string;
};

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function line(item: CorpusItem, text?: string, detail?: string | null): SummaryLine {
  return { text: text ?? item.title, detail: detail === undefined ? item.detail : detail, date: iso(item.date), source: toSourceRef(item), origin: ORIGIN_LABELS[item.origin] };
}

export async function buildConsultationSummary(patientId: string, opts: SummaryOptions, now: Date = new Date()): Promise<ConsultationSummary> {
  const scope: AssistantScope = { viewer: "patient", patientId };
  const [corpus, categories, patient] = await Promise.all([
    loadCorpus(scope),
    db.medicalCategory.findMany({ where: { isActive: true }, select: { slug: true, name: true } }),
    db.patientProfile.findUniqueOrThrow({ where: { id: patientId }, select: { dateOfBirth: true, user: { select: { firstName: true, lastName: true } } } }),
  ]);
  const general = opts.specialty === "general";
  const specialtyName = general ? "General" : (categories.find((c) => c.slug === opts.specialty)?.name ?? "General");
  const period = SUMMARY_PERIODS.find((p) => p.value === opts.period) ?? SUMMARY_PERIODS[2];
  const since = period.months ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - period.months, now.getUTCDate())) : null;
  const inPeriod = (i: CorpusItem) => !since || (i.date !== null && i.date >= since);
  const inSpecialty = (i: CorpusItem) => general || i.categorySlug === opts.specialty;
  const include = new Set(opts.include);
  const byDateDesc = (a: CorpusItem, b: CorpusItem) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0);
  const of = (kind: CorpusItem["kind"]) => corpus.filter((i) => i.kind === kind);

  const sections: SummarySection[] = [];

  if (include.has("medications")) {
    const dmy = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/");
    const meds = of("medication");
    const current = meds.filter((m) => m.status === "ACTIVE");
    const previous = meds.filter((m) => m.status !== "ACTIVE");
    sections.push({
      key: "medications",
      title: "Medicación actual",
      note: "Según lo registrado en Vitalia. Confirmá con tu médico cualquier cambio.",
      lines: current.map((m) => line(m, m.title, [m.detail, m.startedOn ? `desde el ${dmy(m.startedOn)}` : null, m.endedOn ? `hasta el ${dmy(m.endedOn)} (fecha prevista)` : null].filter(Boolean).join(" · ") || null)),
      empty: "No hay medicación actual registrada.",
    });
    if (previous.length) {
      sections.push({
        key: "medications-previous",
        title: "Medicación anterior",
        lines: previous.map((m) =>
          line(m, m.title, [MEDICATION_STATUS_LABELS[m.status as keyof typeof MEDICATION_STATUS_LABELS] ?? null, m.detail, m.startedOn ? `desde el ${dmy(m.startedOn)}` : null, m.endedOn ? `hasta el ${dmy(m.endedOn)}` : null].filter(Boolean).join(" · ") || null),
        ),
        empty: "",
      });
    }
  }
  if (include.has("allergies")) {
    sections.push({ key: "allergies", title: "Alergias", lines: of("allergy").map((a) => line(a)), empty: "No hay alergias registradas." });
  }
  if (include.has("conditions")) {
    // Los antecedentes son de toda la vida: no se filtran por período.
    const conds = of("condition").sort((a, b) => (a.status === b.status ? 0 : a.status === "ACTIVE" ? -1 : 1));
    sections.push({
      key: "conditions",
      title: "Antecedentes relevantes",
      lines: [...conds, ...of("surgery").sort(byDateDesc), ...of("hospitalization").sort(byDateDesc), ...of("family")].map((x) =>
        line(x, x.kind === "family" ? `Antecedente familiar: ${x.title}` : x.kind === "surgery" ? `Cirugía: ${x.title}` : x.title),
      ),
      empty: "No hay antecedentes registrados.",
    });
  }
  const studies = include.has("studies")
    ? of("record")
        .filter((r) => inPeriod(r) && inSpecialty(r) && (general || r.categorySlug !== "laboratorio" || opts.specialty === "laboratorio"))
        .sort(byDateDesc)
        .slice(0, 15)
    : [];
  if (include.has("studies")) {
    sections.push({
      key: "studies",
      title: general ? "Últimos estudios" : `Últimos estudios de ${specialtyName.toLowerCase()}`,
      lines: studies.map((r) => line(r, r.title, [r.institution, r.professional].filter(Boolean).join(" · ") || null)),
      empty: "No hay estudios en el período elegido.",
    });
  }
  if (include.has("labs")) {
    const wanted = SPECIALTY_CONCEPTS[opts.specialty];
    const latest = new Map<string, CorpusItem>();
    for (const m of of("measurement").filter(inPeriod).sort(byDateDesc)) {
      if (!m.conceptKey || latest.has(m.conceptKey)) continue;
      if (wanted && wanted.length && !wanted.includes(m.conceptKey)) continue;
      latest.set(m.conceptKey, m);
    }
    const ordered = [...latest.values()].sort((a, b) => {
      const order = wanted?.length ? wanted : [];
      return (order.indexOf(a.conceptKey!) + 1 || 99) - (order.indexOf(b.conceptKey!) + 1 || 99) || a.title.localeCompare(b.title, "es");
    });
    const pending = await db.medicalMeasurement.count({ where: { patientId, reviewStatus: "PENDING", ...(since ? { measuredOn: { gte: since } } : {}) } });
    sections.push({
      key: "labs",
      title: "Últimos resultados disponibles",
      note:
        "Sólo resultados confirmados por el paciente; los rangos de referencia son los informados por cada laboratorio." +
        (pending ? ` Hay ${pending === 1 ? "1 resultado sin confirmar" : `${pending} resultados sin confirmar`} en el período que no se incluyen.` : ""),
      lines: ordered.map((m) => line(m, m.title, `${m.detail}${m.reference ? ` (referencia del laboratorio: ${m.reference})` : ""}`)),
      empty: "No hay resultados de laboratorio confirmados en el período elegido.",
    });
  }
  const reports = include.has("reports") ? of("report").filter((r) => inPeriod(r) && inSpecialty(r)).sort(byDateDesc).slice(0, 10) : [];
  if (include.has("reports")) {
    sections.push({
      key: "reports",
      title: "Informes profesionales",
      lines: reports.map((r) => line(r, r.title, [r.professional, r.specialty].filter(Boolean).join(" · ") || null)),
      empty: "No hay informes profesionales en el período elegido.",
    });
  }

  // Documentos relacionados: estudios, informes y los análisis de origen de los resultados.
  const labSources = sections.find((s) => s.key === "labs")?.lines.map((l) => l.source?.href) ?? [];
  const recordItems = new Map<string, CorpusItem>();
  for (const r of [...studies, ...reports]) recordItems.set(r.id, r);
  for (const r of of("record")) if (r.href && labSources.includes(r.href)) recordItems.set(r.id, r);
  const documents = [...recordItems.values()].filter((r) => (r.fileCount ?? 0) > 0 || r.kind === "report").sort(byDateDesc).map(toSourceRef);

  const dob = patient.dateOfBirth;
  let age: number | null = null;
  if (dob) {
    age = now.getUTCFullYear() - dob.getUTCFullYear();
    if (now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate())) age--;
  }

  return {
    title: general ? "Resumen para consulta" : `Resumen para consulta de ${specialtyName.toLowerCase()}`,
    patientName: `${patient.user.firstName} ${patient.user.lastName}`,
    age,
    specialtyName,
    periodLabel: period.label,
    generatedAt: now.toISOString(),
    sections,
    documents,
    disclaimer: SUMMARY_DISCLAIMER,
  };
}
