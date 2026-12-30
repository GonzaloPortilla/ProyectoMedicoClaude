/**
 * Cálculo del próximo aviso de un recordatorio (puro, sin base de datos).
 *
 * Todo se interpreta en hora de Argentina (UTC−3, sin horario de verano). Las fechas de
 * inicio/fin son días calendario guardados a las 00:00 UTC.
 */
export type ScheduleInput = {
  frequency: "ONCE" | "DAILY" | "WEEKLY" | "MONTHLY";
  timeOfDay: string; // "HH:MM"
  daysOfWeek: number[]; // 0 = domingo
  dayOfMonth: number | null;
  startDate: Date;
  endDate: Date | null;
};

const OFFSET_H = 3; // UTC−3
const DAY = 86_400_000;

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Día calendario argentino (a las 00:00 UTC) de un instante. */
export function arDay(instant: Date): Date {
  const shifted = new Date(instant.getTime() - OFFSET_H * 3600_000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

/** Instante UTC de un día calendario argentino a una hora "HH:MM". */
export function arInstant(day: Date, time: string): Date {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h + OFFSET_H, m));
}

function matches(s: ScheduleInput, day: Date): boolean {
  switch (s.frequency) {
    case "ONCE":
      return day.getTime() === s.startDate.getTime();
    case "DAILY":
      return true;
    case "WEEKLY": {
      const days = s.daysOfWeek.length ? s.daysOfWeek : [s.startDate.getUTCDay()];
      return days.includes(day.getUTCDay());
    }
    case "MONTHLY": {
      const target = s.dayOfMonth ?? s.startDate.getUTCDate();
      const lastDay = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
      return day.getUTCDate() === Math.min(target, lastDay);
    }
  }
}

/** Próximo aviso estrictamente posterior a `after`, o null si ya no habrá más. */
export function computeNextRun(s: ScheduleInput, after: Date): Date | null {
  if (!TIME_RE.test(s.timeOfDay)) return null;
  let day = new Date(Math.max(s.startDate.getTime(), arDay(after).getTime()));
  for (let i = 0; i < 400; i++, day = new Date(day.getTime() + DAY)) {
    if (s.endDate && day > s.endDate) return null;
    if (s.frequency === "ONCE" && day > s.startDate) return null;
    if (!matches(s, day)) continue;
    const at = arInstant(day, s.timeOfDay);
    if (at > after) return at;
  }
  return null;
}

/** Ocurrencias entre dos instantes (para la agenda). */
export function occurrencesBetween(s: ScheduleInput, from: Date, to: Date, max = 60): Date[] {
  const out: Date[] = [];
  let cursor = new Date(from.getTime() - 1);
  while (out.length < max) {
    const next = computeNextRun(s, cursor);
    if (!next || next > to) break;
    out.push(next);
    cursor = next;
  }
  return out;
}
