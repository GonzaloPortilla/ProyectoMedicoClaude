"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withFormErrors } from "@/server/action-errors";
import type { FormState } from "@/lib/form";
import { authorizePatient } from "@/server/patient/context";
import { requestContext } from "@/server/audit/request";
import { limiters } from "@/server/auth/rate-limit";
import { parseResourceId, type ResourceRef } from "@/features/access/resources";
import { createShareLink, guestCookieName, resolveShareToken, revokeShareLink, signGuestSession, verifySharePin, SHARE_DURATIONS, type ShareDuration } from "@/server/sharing/links";
import { changeEmergencyQr, type QrAction } from "@/server/sharing/emergency";
import { qrDataUrl } from "@/server/sharing/qr";
import { isTokenShape } from "@/server/sharing/tokens";

const FORBIDDEN: FormState = { status: "error", message: "No tenés permiso para realizar esta acción." };

export type CreateShareState = FormState & { created?: { id: string; url: string; qr: string; pin: string | null; expiresAt: string } };

/** "28/12/2026 18:30" en hora argentina (UTC−3) → Date. */
function parseLocalDateTime(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const createShareLinkAction = withFormErrors("createShareLinkAction", async (_prev: CreateShareState, formData: FormData): Promise<CreateShareState> => {
  const ctx = await authorizePatient("share", formData);
  if (!ctx) return FORBIDDEN;
  if (!limiters.sensitive.consume(`share:${ctx.user.id}`).allowed) return { status: "error", message: "Creaste muchos accesos seguidos. Esperá unos minutos." };
  const resources = formData.getAll("resources").map(String).map(parseResourceId).filter((r): r is ResourceRef => !!r);
  const duration = String(formData.get("duration") ?? "") as ShareDuration;
  const pinMode = String(formData.get("pinMode") ?? "none");
  const label = String(formData.get("label") ?? "").trim().slice(0, 80) || null;
  const values = { duration, pinMode, label: label ?? "", customUntil: String(formData.get("customUntil") ?? "") };
  if (!SHARE_DURATIONS.some((d) => d.value === duration)) return { status: "error", fieldErrors: { duration: ["Elegí una duración."] }, values };
  const result = await createShareLink(
    ctx.patientId,
    ctx.user.id,
    {
      resources,
      duration,
      customUntil: parseLocalDateTime(String(formData.get("customUntil") ?? "")),
      label,
      pin: pinMode === "generate" ? { mode: "generate" } : pinMode === "custom" ? { mode: "custom", value: String(formData.get("pin") ?? "").trim() } : { mode: "none" },
    },
    await requestContext(),
  );
  if (!result.ok) return { status: "error", values, ...(result.field ? { fieldErrors: { [result.field]: [result.error] } } : { message: result.error }) };
  revalidatePath("/patient/share");
  // El PIN generado se muestra UNA sola vez (en la base sólo queda su hash).
  return { status: "success", created: { id: result.id, url: result.url, qr: await qrDataUrl(result.url), pin: result.pin, expiresAt: result.expiresAt.toISOString() } };
});

export async function revokeShareLinkAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("share", formData);
  if (!ctx) redirect("/login");
  const id = String(formData.get("id") ?? "");
  const ok = await revokeShareLink(ctx.patientId, ctx.user.id, id, await requestContext());
  revalidatePath("/patient/share");
  redirect(ok ? "/patient/share?revoked=1" : "/patient/share");
}

export type PinState = { error?: string };

/** El profesional invitado ingresa el PIN. Sin cuenta: queda una cookie firmada y de corta duración. */
export async function verifySharePinAction(_prev: PinState, formData: FormData): Promise<PinState> {
  const token = formData.get("token");
  const pin = String(formData.get("pin") ?? "").replace(/\s/g, "");
  if (!isTokenShape(token)) return { error: "El enlace no es válido." };
  const reqCtx = await requestContext();
  if (!limiters.sharePin.consume(`pin:${reqCtx.ip}`).allowed) return { error: "Demasiados intentos desde esta conexión. Probá más tarde." };
  const result = await verifySharePin(token, pin, reqCtx);
  if (result === "locked") return { error: "Por seguridad, el acceso quedó bloqueado unos minutos por intentos fallidos." };
  if (result === "revoked" || result === "unavailable") redirect(`/s/${token}`);
  if (result === "wrong") return { error: "El PIN no es correcto." };
  const share = await resolveShareToken(token);
  if (share.status !== "ok") redirect(`/s/${token}`);
  const session = signGuestSession(share.linkId, share.expiresAt);
  (await cookies()).set(guestCookieName(share.linkId), session.value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: `/s/${token}`,
    expires: session.expires,
  });
  redirect(`/s/${token}`);
}

export async function emergencyQrAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("share", formData);
  if (!ctx) redirect("/login");
  const action = formData.get("action");
  if (action !== "enable" && action !== "disable" && action !== "regenerate") redirect("/patient/emergency");
  // Activar exige confirmar el aviso: nunca se activa sin una decisión explícita.
  if (action === "enable" && formData.get("confirm") !== "on") redirect("/patient/emergency?qr=confirm");
  await changeEmergencyQr(ctx.patientId, ctx.user.id, action as QrAction, await requestContext());
  revalidatePath("/patient/emergency");
  redirect(`/patient/emergency?qr=${action}#qr`);
}
