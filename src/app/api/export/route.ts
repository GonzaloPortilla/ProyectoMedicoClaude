import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/cookie-names";
import { validateSessionToken } from "@/server/auth/session";
import { buildPersonalDataExport, buildPersonExport } from "@/server/privacy/export";
import { actorTypeFor, audit } from "@/server/audit/log";
import { limiters } from "@/server/auth/rate-limit";
import { authorizePatient } from "@/server/patient/context";
import { buildConsultationSummary, SUMMARY_SECTIONS } from "@/server/assistant/summary";
import { summaryToPdf } from "@/server/assistant/summary-pdf";
import { exportPackageEntries } from "@/server/portability/package";
import { zipStream } from "@/server/portability/zip";

/**
 * "Descargar mi información" (Fases 4 y 10): JSON estructurado, PDF legible o ZIP completo.
 *
 * - Sólo POST desde el mismo origen (CSRF) y con límite de frecuencia.
 * - Pacientes: exporta la persona ACTIVA. La propia siempre; una persona a cargo sólo con
 *   permiso de gestionar (`manage`). Médicos y administradores: sólo los datos de su cuenta.
 * - Cada exportación queda auditada con su formato.
 */
const HEADERS = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return new NextResponse("Origen no permitido", { status: 403 });

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await validateSessionToken(token) : null;
  if (!session) return new NextResponse("No autenticado", { status: 401 });
  if (!limiters.sensitive.consume(`export:${session.user.id}`).allowed) return new NextResponse("Demasiadas exportaciones seguidas. Probá en unos minutos.", { status: 429 });

  const form = await request.formData().catch(() => null);
  const format = form?.get("format") === "zip" ? "zip" : form?.get("format") === "pdf" ? "pdf" : "json";
  const isPatient = session.user.roles.includes("PATIENT");
  const ctx = isPatient ? await authorizePatient("manage", form) : null;
  if (isPatient && !ctx) return new NextResponse("No tenés permiso para exportar la información de este perfil.", { status: 403 });
  if (!ctx && format !== "json") return new NextResponse("Formato no disponible para esta cuenta.", { status: 400 });

  await audit(
    { action: "DATA_EXPORTED", actorType: actorTypeFor(session.user.roles), actorUserId: session.user.id, subjectPatientId: ctx?.patientId ?? null, resourceType: ctx ? "PATIENT_PROFILE" : "USER", resourceId: ctx?.patientId ?? session.user.id, metadata: { format, kind: ctx && !ctx.person.own ? "dependent" : "own" } },
    { ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: request.headers.get("user-agent") },
  );

  const date = new Date().toISOString().slice(0, 10);
  const who = ctx && !ctx.person.own ? `-${ctx.person.firstName.toLowerCase().replace(/[^a-z0-9]+/g, "")}` : "";
  if (format === "zip" && ctx) {
    return new NextResponse(zipStream(exportPackageEntries(ctx.patientId)), {
      status: 200,
      headers: { ...HEADERS, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="mi-informacion-vitalia${who}-${date}.zip"` },
    });
  }
  if (format === "pdf" && ctx) {
    const summary = await buildConsultationSummary(ctx.patientId, { specialty: "general", period: "all", include: SUMMARY_SECTIONS.map((s) => s.key) });
    return new NextResponse(new Uint8Array(summaryToPdf(summary)), {
      status: 200,
      headers: { ...HEADERS, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="resumen-vitalia${who}-${date}.pdf"` },
    });
  }
  const data = ctx && !ctx.person.own ? { exportedAt: new Date().toISOString(), format: "vitalia-person-export/v2", ...(await buildPersonExport(ctx.patientId)) } : await buildPersonalDataExport(session.user.id, ctx?.patientId ?? null);
  return new NextResponse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2), {
    status: 200,
    headers: { ...HEADERS, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="mis-datos-vitalia${who}-${date}.json"` },
  });
}
