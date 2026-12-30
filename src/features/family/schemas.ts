import { z } from "zod";
import { optText, reqText } from "@/lib/zod-helpers";
import { parseDateOnly } from "@/lib/text";

const relationship = z.enum(["PARENT", "LEGAL_GUARDIAN", "CHILD", "CAREGIVER", "OTHER"], { error: "Elegí el vínculo" });
const sex = z.enum(["FEMALE", "MALE", "OTHER", "UNDISCLOSED"]).nullable();
const dob = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const d = parseDateOnly(v);
    if (!d || d > new Date() || d.getUTCFullYear() < 1900) {
      ctx.addIssue({ code: "custom", message: "Fecha no válida" });
      return z.NEVER;
    }
    return d;
  });

export const dependentSchema = z.object({
  firstName: reqText(100, "Escribí el nombre"),
  lastName: reqText(100, "Escribí el apellido"),
  dateOfBirth: dob,
  sex,
  relationship,
  evidenceType: optText(100),
  note: optText(300),
  declaration: z.literal(true, { error: "Tenés que confirmar la declaración" }),
});

export const basicsSchema = z.object({
  firstName: reqText(100, "Escribí el nombre"),
  lastName: reqText(100, "Escribí el apellido"),
  dateOfBirth: dob,
  sex,
});

export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Email no válido").max(254),
  relationship,
  evidenceType: optText(100),
  canEdit: z.boolean(),
  canShare: z.boolean(),
  canManage: z.boolean(),
});
