import "server-only";
import { cookies } from "next/headers";
import { guestCookieName, resolveShareToken, verifyGuestSession, type ResolvedShare } from "@/server/sharing/links";

export type GuestState =
  | { kind: "error"; status: "invalid" | "expired" | "revoked" }
  | { kind: "pin"; share: Extract<ResolvedShare, { status: "ok" }> }
  | { kind: "ok"; share: Extract<ResolvedShare, { status: "ok" }> };

/** Estado del invitado en cada página: el enlace se valida SIEMPRE contra la base. */
export async function guestState(token: string): Promise<GuestState> {
  const share = await resolveShareToken(token);
  if (share.status !== "ok") return { kind: "error", status: share.status };
  if (share.needsPin && !verifyGuestSession(share.linkId, (await cookies()).get(guestCookieName(share.linkId))?.value)) return { kind: "pin", share };
  return { kind: "ok", share };
}
