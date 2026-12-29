import "server-only";
import QRCode from "qrcode";

/** QR como imagen SVG embebida. Contiene SÓLO la URL con el token: ningún dato médico. */
export async function qrDataUrl(url: string): Promise<string> {
  const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
