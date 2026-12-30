import { NextResponse, type NextRequest } from "next/server";
import { authorizePatient } from "@/server/patient/context";
import { buildConsultationSummary } from "@/server/assistant/summary";
import { summaryToPdf } from "@/server/assistant/summary-pdf";
import { parseSummaryOptions } from "@/features/assistant/summary-options";
import { listActiveCategories } from "@/server/medical/records";
import { limiters } from "@/server/auth/rate-limit";
import { audit } from "@/server/audit/log";

/**
 * Descarga del resumen para consulta en PDF. POST desde el mismo origen (protección CSRF),
 * sesión de paciente y sólo sus propios datos.
 */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host) return new NextResponse("Origen no permitido", { status: 403 });
  const ctx = await authorizePatient("view");
  if (!ctx) return new NextResponse("No autenticado", { status: 401 });
  if (!limiters.assistant.consume(`summary:${ctx.user.id}`).allowed) return new NextResponse("Demasiadas descargas seguidas. Probá en unos minutos.", { status: 429 });

  const form = await request.formData();
  const categories = await listActiveCategories();
  const opts = parseSummaryOptions(
    (k) => (typeof form.get(k) === "string" ? (form.get(k) as string) : null),
    (k) => form.getAll(k).filter((v): v is string => typeof v === "string"),
    categories.map((c) => c.slug),
  );
  if (!opts.include.length) return new NextResponse("Elegí al menos una sección.", { status: 400 });
  const summary = await buildConsultationSummary(ctx.patientId, opts);
  await audit(
    { action: "CONSULTATION_SUMMARY_GENERATED", actorType: "PATIENT", actorUserId: ctx.user.id, subjectPatientId: ctx.patientId, resourceType: "PATIENT", resourceId: ctx.patientId, metadata: { kind: "pdf", categorySlug: opts.specialty, duration: opts.period, sections: opts.include } },
    { ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: request.headers.get("user-agent") },
  );
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(new Uint8Array(summaryToPdf(summary)), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="resumen-consulta-${date}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
