import { Fingerprint } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { formatDateTime } from "@/features/access/format";
import type { Provenance } from "@/server/provenance/service";

const METHOD_LABELS: Record<string, string> = { PDF_TEXT: "texto del PDF", OCR: "reconocimiento de texto (OCR)", MANUAL: "carga manual", STRUCTURED_IMPORT: "importación estructurada" };

/** "Procedencia": quién, cuándo, de dónde, si se modificó, si fue automático y quién confirmó. */
export function ProvenanceCard({ p }: { p: Provenance }) {
  const rows: [string, string][] = [
    ["Origen", p.sourceLabel],
    ["Creado", `${formatDateTime(p.createdAt)}${p.createdBy ? ` · ${p.createdBy}` : ""}`],
  ];
  if (p.institution) rows.push(["Institución", p.institution.catalog ? `${p.institution.name} → ${p.institution.catalog}` : `${p.institution.name} (texto libre)`]);
  if (p.professional) rows.push(["Profesional", [p.professional.structured ?? p.professional.text, p.professional.status].filter(Boolean).join(" · ")]);
  rows.push(["Modificaciones", p.modified.count ? `${p.modified.count}${p.modified.lastAt ? ` · última: ${formatDateTime(p.modified.lastAt)}` : ""}` : "Sin modificaciones registradas"]);
  if (p.extraction)
    rows.push([
      "Extracción automática",
      `Sí${p.extraction.method ? `, por ${METHOD_LABELS[p.extraction.method] ?? p.extraction.method}` : ""}. ${p.extraction.confirmed} confirmado(s), ${p.extraction.pending} sin confirmar, ${p.extraction.edited} corregido(s) a mano.${p.extraction.confirmedBy.length ? ` Confirmó: ${p.extraction.confirmedBy.join(", ")}.` : ""}`,
    ]);
  for (const x of p.external) rows.push(["Sistema externo", `${x.organization ?? x.connectorId} · ID ${x.externalId}${x.version ? ` · versión ${x.version}` : ""} · importado ${formatDateTime(x.importedAt)}`]);

  return (
    <Card className="mt-5" data-testid="provenance">
      <CardHeader title="Procedencia" description="De dónde viene esta información y qué le pasó desde que llegó." />
      <CardBody className="space-y-4">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-soft">{k}</dt>
              <dd className="text-ink">{v}</dd>
            </div>
          ))}
        </dl>
        {p.events.length ? (
          <details className="text-sm">
            <summary className="flex cursor-pointer items-center gap-1.5 text-ink-soft">
              <Fingerprint className="size-4" aria-hidden /> Historial auditado ({p.events.length})
            </summary>
            <ol className="mt-2 space-y-1 border-l border-line pl-4">
              {p.events.map((e, i) => (
                <li key={i}>
                  <span className="text-muted">{formatDateTime(e.at)}</span> — {e.label}
                  {e.actor ? ` · ${e.actor}` : ""}
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </CardBody>
    </Card>
  );
}
