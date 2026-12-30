/**
 * FASE 9 — lógica pura: horarios de recordatorios, textos (sin modificar tratamientos),
 * formato de medicación, validación de métricas, esquemas y reintentos de la cola.
 */
import { describe, expect, it } from "vitest";
import { arDay, arInstant, computeNextRun, occurrencesBetween, type ScheduleInput } from "@/server/reminders/schedule";
import { reminderText } from "@/features/reminders/text";
import { medicationDetail, medicationDose, MEDICATION_STATUS_LABELS } from "@/features/medications/format";
import { formatMetric, manualKey, parseManualKey, METRICS } from "@/features/metrics/config";
import { validateMetric } from "@/server/metrics/service";
import { medicationSchema } from "@/features/medications/schemas";
import { reminderSchema } from "@/features/reminders/schemas";
import { eventSchema } from "@/features/calendar/schemas";
import { backoffMs } from "@/server/jobs/queue";
import { ORIGIN_LABELS } from "@/components/status/source-badge";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const base: ScheduleInput = { frequency: "DAILY", timeOfDay: "09:00", daysOfWeek: [], dayOfMonth: null, startDate: day("2026-12-01"), endDate: null };

describe("horarios de recordatorios (hora de Argentina)", () => {
  it("09:00 en Argentina es 12:00 UTC y el día calendario se calcula en UTC−3", () => {
    expect(arInstant(day("2026-12-29"), "09:00").toISOString()).toBe("2026-12-29T12:00:00.000Z");
    expect(arDay(new Date("2026-12-30T02:30:00Z")).toISOString()).toBe("2026-12-29T00:00:00.000Z");
  });

  it("diario: el próximo es hoy si todavía no pasó, si no mañana", () => {
    expect(computeNextRun(base, new Date("2026-12-29T11:00:00Z"))!.toISOString()).toBe("2026-12-29T12:00:00.000Z");
    expect(computeNextRun(base, new Date("2026-12-29T12:00:00Z"))!.toISOString()).toBe("2026-12-30T12:00:00.000Z");
  });

  it("respeta inicio y fin", () => {
    expect(computeNextRun({ ...base, startDate: day("2027-01-05") }, new Date("2026-12-29T00:00:00Z"))!.toISOString()).toBe("2027-01-05T12:00:00.000Z");
    expect(computeNextRun({ ...base, endDate: day("2026-12-29") }, new Date("2026-12-29T13:00:00Z"))).toBeNull();
  });

  it("semanal: sólo los días elegidos", () => {
    // 29/12/2026 es martes (2). Lunes (1) y jueves (4).
    const s = { ...base, frequency: "WEEKLY" as const, daysOfWeek: [1, 4] };
    expect(computeNextRun(s, new Date("2026-12-29T13:00:00Z"))!.toISOString()).toBe("2026-12-31T12:00:00.000Z");
  });

  it("mensual: día 31 en un mes corto cae el último día", () => {
    const s = { ...base, frequency: "MONTHLY" as const, dayOfMonth: 31, startDate: day("2027-02-01") };
    expect(computeNextRun(s, new Date("2027-02-01T00:00:00Z"))!.toISOString()).toBe("2027-02-28T12:00:00.000Z");
  });

  it("una sola vez: después de la fecha ya no hay avisos", () => {
    const s = { ...base, frequency: "ONCE" as const, startDate: day("2026-12-30") };
    expect(computeNextRun(s, new Date("2026-12-29T00:00:00Z"))!.toISOString()).toBe("2026-12-30T12:00:00.000Z");
    expect(computeNextRun(s, new Date("2026-12-30T12:00:00Z"))).toBeNull();
  });

  it("horario inválido: nunca programa", () => {
    expect(computeNextRun({ ...base, timeOfDay: "25:00" }, new Date())).toBeNull();
  });

  it("ocurrencias en un rango (para la agenda)", () => {
    const occ = occurrencesBetween(base, new Date("2026-12-29T00:00:00Z"), new Date("2027-01-01T23:59:00Z"));
    expect(occ.map((d) => d.toISOString().slice(0, 10))).toEqual(["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(occurrencesBetween(base, new Date("2026-12-29T00:00:00Z"), new Date("2027-03-01T00:00:00Z"), 3)).toHaveLength(3);
  });
});

describe("textos de recordatorios: recuerdan, no indican", () => {
  const med = { name: "Enalapril", doseAmount: "10", doseUnit: "mg", dosage: null };

  it("«Enalapril 10 mg — 09:00»", () => {
    expect(reminderText({ type: "MEDICATION", title: "Enalapril", timeOfDay: "09:00", medication: med })).toBe("Enalapril 10 mg — 09:00");
    expect(reminderText({ type: "MEDICATION", title: "X", timeOfDay: "21:30", medication: { name: "Paracetamol", doseAmount: "0.5", doseUnit: "g", dosage: null } })).toBe("Paracetamol 0,5 g — 21:30");
    expect(reminderText({ type: "MEDICATION", title: "X", timeOfDay: "08:00", medication: { name: "Losartán", doseAmount: null, doseUnit: null, dosage: "50 mg" } })).toBe("Losartán 50 mg — 08:00");
  });

  it("turnos, estudios y controles", () => {
    expect(reminderText({ type: "APPOINTMENT", title: "Consulta con clínica médica", timeOfDay: "19:00", eventWhen: "mañana a las 10:30" })).toBe("Consulta: Consulta con clínica médica — mañana a las 10:30");
    expect(reminderText({ type: "CHECKUP", title: "Control cardiológico", timeOfDay: "09:00", eventWhen: "febrero de 2027" })).toBe("Control: Control cardiológico — febrero de 2027");
  });

  it("nunca sugiere tomar, cambiar ni dejar un tratamiento", () => {
    const FORBIDDEN = /tom[aá] otra|otra dosis|deber[ií]as|dej[aá] de|suspend|aument|reduc|duplic|cambi[aá]/i;
    const samples = [
      reminderText({ type: "MEDICATION", title: "", timeOfDay: "09:00", medication: med }),
      ...(["APPOINTMENT", "STUDY", "CHECKUP"] as const).map((type) => reminderText({ type, title: "Algo", timeOfDay: "09:00", eventWhen: "hoy" })),
    ];
    for (const s of samples) expect(s).not.toMatch(FORBIDDEN);
  });
});

describe("medicación: formato, estados y procedencia", () => {
  it("dosis estructurada o texto anterior", () => {
    expect(medicationDose({ doseAmount: "10.000", doseUnit: "mg" })).toBe("10 mg");
    expect(medicationDose({ doseAmount: "2.500", doseUnit: "mg" })).toBe("2,5 mg");
    expect(medicationDose({ doseAmount: null, dosage: "1 comprimido" })).toBe("1 comprimido");
    expect(medicationDetail({ doseAmount: "10", doseUnit: "mg", frequency: "Cada 12 horas", scheduleTimes: ["09:00", "21:00"] })).toBe("10 mg · Cada 12 horas · 09:00 y 21:00");
  });

  it("los cuatro estados y los cuatro orígenes pedidos", () => {
    expect(Object.values(MEDICATION_STATUS_LABELS)).toEqual(["Actual", "Finalizado", "Suspendido", "Histórico"]);
    expect(ORIGIN_LABELS.PATIENT).toBe("Declarado por el paciente");
    expect(ORIGIN_LABELS.DOCTOR).toBe("Indicado por un médico");
    expect(ORIGIN_LABELS.DOCUMENT).toBe("Extraído de documento");
    expect(ORIGIN_LABELS.INSTITUTION).toBe("Importado de institución");
  });

  it("esquema: unidad obligatoria con dosis, horarios válidos, estado válido", () => {
    const ok = medicationSchema.safeParse({ name: "Enalapril", doseAmount: "10", doseUnit: "mg", scheduleTimes: ["09:00"], status: "ACTIVE" });
    expect(ok.success && ok.data.doseAmount).toBe("10");
    expect(medicationSchema.safeParse({ name: "X", doseAmount: "10", scheduleTimes: [], status: "ACTIVE" }).success).toBe(false);
    expect(medicationSchema.safeParse({ name: "X", scheduleTimes: ["9am"], status: "ACTIVE" }).success).toBe(false);
    expect(medicationSchema.safeParse({ name: "X", scheduleTimes: [], status: "OTRO" }).success).toBe(false);
    expect(medicationSchema.safeParse({ name: "X", doseAmount: "-1", doseUnit: "mg", scheduleTimes: [], status: "ACTIVE" }).success).toBe(false);
    // El origen no es un campo del formulario: lo fija el servidor.
    const withSource = medicationSchema.safeParse({ name: "X", scheduleTimes: [], status: "ACTIVE", source: "DOCTOR" });
    expect(withSource.success && "source" in withSource.data).toBe(false);
  });
});

describe("métricas manuales", () => {
  const now = new Date("2026-12-29T15:00:00Z");
  it("valida plausibilidad (sin interpretar)", () => {
    expect(validateMetric({ type: "WEIGHT", value: 76.5, value2: null, measuredAt: now, note: null }, now).ok).toBe(true);
    expect(validateMetric({ type: "WEIGHT", value: 750, value2: null, measuredAt: now, note: null }, now).ok).toBe(false);
    expect(validateMetric({ type: "BLOOD_PRESSURE", value: 120, value2: 80, measuredAt: now, note: null }, now).ok).toBe(true);
    expect(validateMetric({ type: "BLOOD_PRESSURE", value: 80, value2: 120, measuredAt: now, note: null }, now).ok).toBe(false);
    expect(validateMetric({ type: "BLOOD_PRESSURE", value: 120, value2: null, measuredAt: now, note: null }, now).ok).toBe(false);
    expect(validateMetric({ type: "HEART_RATE", value: 70, value2: 10, measuredAt: now, note: null }, now).ok).toBe(false);
    expect(validateMetric({ type: "TEMPERATURE", value: 36.6, value2: null, measuredAt: new Date(now.getTime() + 3600_000), note: null }, now).ok).toBe(false);
  });

  it("las claves manuales nunca coinciden con las de laboratorio", () => {
    expect(manualKey("WEIGHT")).toBe("manual:WEIGHT");
    expect(parseManualKey("manual:GLUCOSE")).toBe("GLUCOSE");
    expect(parseManualKey("glucose")).toBeNull();
    expect(parseManualKey("manual:INVENTADA")).toBeNull();
    expect(METRICS.GLUCOSE.labKey).toBe("glucose");
    expect(formatMetric("BLOOD_PRESSURE", 120, 80)).toBe("120/80");
    expect(formatMetric("WEIGHT", "76.50")).toBe("76,5");
  });
});

describe("esquemas de recordatorios y agenda", () => {
  it("semanal sin días y única sin fecha son inválidos", () => {
    expect(reminderSchema.safeParse({ type: "CHECKUP", title: "Control", frequency: "WEEKLY", timeOfDay: "09:00", daysOfWeek: [] }).success).toBe(false);
    expect(reminderSchema.safeParse({ type: "CHECKUP", title: "Control", frequency: "ONCE", timeOfDay: "09:00", daysOfWeek: [] }).success).toBe(false);
    expect(reminderSchema.safeParse({ type: "CHECKUP", title: "Control", frequency: "DAILY", timeOfDay: "9", daysOfWeek: [] }).success).toBe(false);
    expect(reminderSchema.safeParse({ type: "CHECKUP", title: "Control", frequency: "WEEKLY", timeOfDay: "09:00", daysOfWeek: ["1", "4"] }).success).toBe(true);
  });

  it("«Control cardiológico — febrero 2027»: precisión de mes", () => {
    const r = eventSchema.safeParse({ type: "CHECKUP", title: "Control cardiológico", precision: "MONTH", month: "2027-02", remind: false });
    expect(r.success && r.data.date.toISOString()).toBe("2027-02-01T00:00:00.000Z");
    expect(eventSchema.safeParse({ type: "CHECKUP", title: "Control", precision: "DAY", remind: false }).success).toBe(false);
    expect(eventSchema.safeParse({ type: "CHECKUP", title: "Control", precision: "DAY", date: "2027-02-10", remind: true }).success).toBe(false);
  });
});

describe("cola de trabajos", () => {
  it("espera creciente entre reintentos", () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([30_000, 120_000, 480_000]);
  });
});
