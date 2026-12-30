import { z } from "zod";
import { parseDateOnly } from "@/lib/text";

/** Ayudantes de validación compartidos por los formularios de la Fase 9. */
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres`)
    .optional()
    .transform((v) => (v ? v : null));

export const reqText = (max: number, message: string) => z.string().trim().min(1, message).max(max, `Máximo ${max} caracteres`);

export const optDate = (opts: { future?: boolean } = {}) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const d = parseDateOnly(v);
      const limit = new Date(Date.now() + (opts.future ? 20 * 366 * 86_400_000 : 86_400_000));
      if (!d || d > limit || d.getUTCFullYear() < 1900) {
        ctx.addIssue({ code: "custom", message: "Fecha no válida" });
        return z.NEVER;
      }
      return d;
    });

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const timeOfDay = z.string().trim().regex(TIME_RE, "Elegí un horario (HH:MM)");
export const optTime = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    if (!TIME_RE.test(v)) {
      ctx.addIssue({ code: "custom", message: "Horario no válido" });
      return z.NEVER;
    }
    return v;
  });

/** Número decimal positivo ("10", "2,5") → string con punto, o null. */
export const optDecimal = (max: number, message = "Número no válido") =>
  z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return null;
      const n = Number(v.replace(",", "."));
      if (!Number.isFinite(n) || n <= 0 || n > max || !/^\d+([.,]\d{1,3})?$/.test(v)) {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return String(n);
    });

export const cuidLike = z.string().trim().max(64).regex(/^[a-z0-9]+$/i, "Identificador no válido");
export const optId = z
  .string()
  .trim()
  .max(64)
  .optional()
  .transform((v) => (v && /^[a-z0-9]+$/i.test(v) ? v : null));
