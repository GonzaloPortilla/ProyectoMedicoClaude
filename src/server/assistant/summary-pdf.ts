import type { ConsultationSummary } from "@/server/assistant/summary";

/**
 * PDF del resumen para consulta, escrito a mano (sin dependencias): texto en Helvetica con
 * codificación WinAnsi (admite acentos y ñ), salto de línea por ancho y paginado A4.
 */

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 50;
const BOTTOM = 60;

type Line = { text: string; size: number; bold?: boolean; color?: [number, number, number]; gapBefore?: number; indent?: number };

/** Caracteres fuera de Latin-1 se reemplazan por equivalentes simples. */
function toLatin1(s: string): string {
  return s
    .replace(/[–—]/g, "-")
    .replace(/[•·]/g, (c) => (c === "•" ? "-" : "·"))
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/…/g, "...")
    .replace(/[^\x20-\xff]/g, "");
}

const esc = (s: string) => toLatin1(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

/** Ancho aproximado de Helvetica: 0,5 em de promedio (0,55 en negrita). */
function wrap(text: string, size: number, width: number, bold = false): string[] {
  const max = Math.max(10, Math.floor(width / (size * (bold ? 0.55 : 0.5))));
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/)) {
      if (!word) continue;
      if ((current ? current.length + 1 : 0) + word.length > max) {
        if (current) out.push(current);
        current = word.length > max ? word.slice(0, max) : word;
      } else current = current ? `${current} ${word}` : word;
    }
    out.push(current);
  }
  return out;
}

const fmt = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : null);

export function summaryToPdf(summary: ConsultationSummary): Buffer {
  const lines: Line[] = [];
  const muted: [number, number, number] = [0.37, 0.4, 0.47];
  lines.push({ text: summary.title, size: 18, bold: true });
  lines.push({ text: `${summary.patientName}${summary.age !== null ? ` · ${summary.age} años` : ""}`, size: 11, gapBefore: 4 });
  lines.push({ text: `Especialidad: ${summary.specialtyName} · Período: ${summary.periodLabel} · Generado el ${fmt(summary.generatedAt.slice(0, 10))}`, size: 9, color: muted, gapBefore: 2 });
  for (const section of summary.sections) {
    lines.push({ text: section.title, size: 13, bold: true, gapBefore: 16 });
    if (section.note) lines.push({ text: section.note, size: 9, color: muted, gapBefore: 2 });
    if (!section.lines.length) lines.push({ text: section.empty, size: 10, color: muted, gapBefore: 4 });
    for (const l of section.lines) {
      const date = fmt(l.date);
      lines.push({ text: `• ${l.text}${date ? ` — ${date}` : ""}`, size: 10, gapBefore: 4 });
      lines.push({ text: [l.detail, l.origin].filter(Boolean).join(" · "), size: 9, color: muted, indent: 10 });
    }
  }
  if (summary.documents.length) {
    lines.push({ text: "Documentos relacionados", size: 13, bold: true, gapBefore: 16 });
    for (const d of summary.documents) {
      const date = fmt(d.date);
      lines.push({ text: `• ${d.title}${d.institution ? ` · ${d.institution}` : ""}${date ? ` — ${date}` : ""}`, size: 10, gapBefore: 3 });
    }
    lines.push({ text: "Los documentos originales están disponibles en la cuenta de Vitalia del paciente.", size: 9, color: muted, gapBefore: 4 });
  }
  lines.push({ text: summary.disclaimer, size: 9, color: muted, gapBefore: 20 });

  // Paginado.
  const pages: string[][] = [[]];
  let y = PAGE_H - MARGIN;
  for (const l of lines) {
    const indent = l.indent ?? 0;
    const wrapped = wrap(l.text, l.size, PAGE_W - 2 * MARGIN - indent, l.bold);
    y -= l.gapBefore ?? 0;
    for (const w of wrapped) {
      const lh = l.size * 1.35;
      if (y - lh < BOTTOM) {
        pages.push([]);
        y = PAGE_H - MARGIN;
      }
      y -= lh;
      const [r, g, b] = l.color ?? [0.07, 0.09, 0.13];
      pages[pages.length - 1]!.push(`${r} ${g} ${b} rg BT /${l.bold ? "F2" : "F1"} ${l.size} Tf ${MARGIN + indent} ${y.toFixed(1)} Td (${esc(w)}) Tj ET`);
    }
  }
  pages.forEach((ops, i) => ops.push(`0.37 0.4 0.47 rg BT /F1 8 Tf ${MARGIN} 30 Td (${esc(`Vitalia · ${summary.title} · página ${i + 1} de ${pages.length}`)}) Tj ET`));

  // Objetos: 1 catálogo, 2 páginas, 3-4 fuentes, luego (página, contenido) por cada hoja.
  const objects: string[] = [];
  const pageIds = pages.map((_, i) => 5 + i * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  pages.forEach((ops, i) => {
    const content = ops.join("\n");
    objects[pageIds[i]!] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[i]! + 1} 0 R >>`;
    objects[pageIds[i]! + 1] = `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;
  });

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(out, "latin1");
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info << /Title (${esc(summary.title)}) /Producer (Vitalia) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
