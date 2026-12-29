import { NextResponse, type NextRequest } from "next/server";
import { authorizeShareFile } from "@/server/sharing/guest";
import { getStorage } from "@/server/storage";

/**
 * Archivos para el profesional invitado. El enlace compartido NO vuelve públicos los archivos:
 * cada pedido valida el enlace (vigente y no revocado), el PIN, el paciente y la categoría.
 */
const MESSAGES = { 401: "Ingresá el PIN desde el enlace compartido.", 403: "El enlace del documento venció. Volvé a abrirlo desde la información compartida.", 404: "No encontrado", 410: "Este acceso ya no está disponible." } as const;

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string; fileId: string }> }) {
  const { token, fileId } = await params;
  const sp = request.nextUrl.searchParams;
  const result = await authorizeShareFile(
    token,
    fileId,
    { exp: sp.get("exp"), sig: sp.get("sig"), download: sp.get("download") },
    (name) => request.cookies.get(name)?.value,
    { ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: request.headers.get("user-agent") },
  );
  if (result.status !== 200) {
    return new NextResponse(MESSAGES[result.status], { status: result.status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
  }
  const { file, disposition } = result;
  let body: Buffer;
  try {
    body = await getStorage().get(file.storageKey);
  } catch {
    return new NextResponse(MESSAGES[404], { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const encodedName = encodeURIComponent(file.originalName);
  const asciiName = file.originalName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(body.length),
      "Content-Disposition": `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "X-Download-Options": "noopen",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
