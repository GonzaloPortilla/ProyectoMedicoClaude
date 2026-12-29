"use client";

import { Check, Download, Printer, Share2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Imprimir, descargar PDF (POST al mismo origen) y compartir (Web Share o copiar al portapapeles). */
export function SummaryActions({ text, title, hidden }: { text: string; title: string; hidden: Record<string, string | string[]> }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    try {
      if (navigator.share) {
        await navigator.share({ title, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // El usuario canceló el diálogo de compartir: no hace falta avisar.
    }
  }
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button type="button" variant="secondary" onClick={() => window.print()}>
        <Printer className="size-4" /> Imprimir
      </Button>
      <form method="post" action="/api/summary/pdf">
        {Object.entries(hidden).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((val) => <input key={`${k}-${val}`} type="hidden" name={k} value={val} />))}
        <Button type="submit" variant="secondary">
          <Download className="size-4" /> Descargar PDF
        </Button>
      </form>
      <Button type="button" variant="secondary" onClick={share}>
        {copied ? <Check className="size-4" /> : <Share2 className="size-4" />} {copied ? "Copiado" : "Compartir"}
      </Button>
    </div>
  );
}
