"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withFormErrors } from "@/server/action-errors";
import { safeValues, zodFieldErrors, type FormState } from "@/lib/form";
import { authorizeRole, getCurrentSession } from "@/server/auth/dal";
import { requestContext } from "@/server/audit/request";
import { authorizePatient } from "@/server/patient/context";
import { basicsSchema, dependentSchema, inviteSchema } from "@/features/family/schemas";
import { acceptLink, createDependent, decideLink, inviteResponsible, revokeLink, switchActivePerson, updateDependentBasics } from "@/server/persons/links";

const FORBIDDEN: FormState = { status: "error", message: "No tenés permiso para realizar esta acción." };
const str = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : undefined);
const id = (v: FormDataEntryValue | null) => (typeof v === "string" && v.length > 0 && v.length <= 64 ? v : null);

/** "Estás viendo": cambia la persona activa de ESTA sesión (validado en el servidor). */
export async function switchPersonAction(formData: FormData): Promise<void> {
  const session = await getCurrentSession();
  const user = await authorizeRole("PATIENT");
  const patientId = id(formData.get("patientId"));
  if (!session || !user || !patientId) return;
  const r = await switchActivePerson(user.id, session.sessionId, patientId, await requestContext());
  if (!r.ok) return;
  revalidatePath("/", "layout");
  redirect("/patient?perfil=1");
}

export const createDependentAction = withFormErrors("createDependentAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const user = await authorizeRole("PATIENT");
  if (!user) return FORBIDDEN;
  const parsed = dependentSchema.safeParse({
    firstName: str(formData.get("firstName")),
    lastName: str(formData.get("lastName")),
    dateOfBirth: str(formData.get("dateOfBirth")),
    sex: str(formData.get("sex")) || null,
    relationship: str(formData.get("relationship")),
    evidenceType: str(formData.get("evidenceType")),
    note: str(formData.get("note")),
    declaration: formData.get("declaration") === "on",
  });
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values: safeValues(formData) };
  const { declaration: _d, ...input } = parsed.data;
  void _d;
  const r = await createDependent(user.id, input, await requestContext());
  if (!r.ok) return { status: "error", values: safeValues(formData), ...(r.field ? { fieldErrors: { [r.field]: [r.error] } } : { message: r.error }) };
  revalidatePath("/patient/family");
  redirect("/patient/family?creado=1");
});

export const inviteResponsibleAction = withFormErrors("inviteResponsibleAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  // Siempre sobre la persona ACTIVA (la propia o una persona a cargo que se gestiona).
  const ctx = await authorizePatient("manage", formData);
  if (!ctx) return FORBIDDEN;
  const parsed = inviteSchema.safeParse({
    email: str(formData.get("email")),
    relationship: str(formData.get("relationship")),
    evidenceType: str(formData.get("evidenceType")),
    canEdit: formData.get("canEdit") === "on",
    canShare: formData.get("canShare") === "on",
    canManage: formData.get("canManage") === "on",
  });
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values: safeValues(formData) };
  const { email, relationship, evidenceType, ...p } = parsed.data;
  const r = await inviteResponsible(ctx.user.id, ctx.patientId, { email, relationship, evidenceType, perms: { canView: true, ...p } }, await requestContext());
  if (!r.ok) return { status: "error", values: safeValues(formData), ...(r.field ? { fieldErrors: { [r.field]: [r.error] } } : { message: r.error }) };
  revalidatePath("/patient/family");
  return { status: "success", message: ctx.person.own ? "Invitación enviada. La otra persona tiene que aceptarla." : "Invitación registrada. Queda pendiente de verificación." };
});

export async function acceptLinkAction(formData: FormData): Promise<void> {
  const user = await authorizeRole("PATIENT");
  const linkId = id(formData.get("linkId"));
  if (!user || !linkId || formData.get("responsibility") !== "on") return;
  await acceptLink(user.id, linkId, await requestContext());
  revalidatePath("/", "layout");
}

export async function revokeLinkAction(formData: FormData): Promise<void> {
  const user = await authorizeRole("PATIENT");
  const linkId = id(formData.get("linkId"));
  if (!user || !linkId) return;
  await revokeLink(user.id, linkId, str(formData.get("reason")) ?? null, await requestContext());
  revalidatePath("/", "layout");
}

export const updateDependentBasicsAction = withFormErrors("updateDependentBasicsAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx || ctx.person.own) return FORBIDDEN;
  const parsed = basicsSchema.safeParse({ firstName: str(formData.get("firstName")), lastName: str(formData.get("lastName")), dateOfBirth: str(formData.get("dateOfBirth")), sex: str(formData.get("sex")) || null });
  if (!parsed.success) return { status: "error", fieldErrors: zodFieldErrors(parsed.error), values: safeValues(formData) };
  const r = await updateDependentBasics(ctx.user.id, ctx.patientId, parsed.data, await requestContext());
  if (!r.ok) return { status: "error", message: r.error };
  revalidatePath("/", "layout");
  return { status: "success", message: "Datos actualizados." };
});

/** Administración: verificar o rechazar un vínculo declarado. */
export const decideLinkAction = withFormErrors("decideLinkAction", async (_prev: FormState, formData: FormData): Promise<FormState> => {
  const admin = await authorizeRole("ADMIN");
  if (!admin) return FORBIDDEN;
  const linkId = id(formData.get("linkId"));
  const decision = formData.get("decision");
  if (!linkId || (decision !== "verify" && decision !== "reject")) return { status: "error", message: "Datos inválidos." };
  const r = await decideLink(admin.id, linkId, decision, str(formData.get("reason")) ?? null, await requestContext());
  if (!r.ok) return { status: "error", ...(r.field ? { fieldErrors: { [r.field]: [r.error] } } : { message: r.error }) };
  revalidatePath("/admin/caregivers");
  return { status: "success", message: decision === "verify" ? "Vínculo verificado." : "Vínculo rechazado." };
});
