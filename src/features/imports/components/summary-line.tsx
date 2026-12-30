import type { ImportSummary } from "@/server/imports/service";

/** "24 documentos · 20 confirmados · 3 para revisar · 1 error" */
export function SummaryLine({ s }: { s: ImportSummary }) {
  const parts = [
    { n: s.confirmed, label: s.confirmed === 1 ? "confirmado" : "confirmados", cls: "text-brand-700" },
    { n: s.needsReview, label: "para revisar", cls: "text-amber-700" },
    { n: s.failed, label: s.failed === 1 ? "error" : "errores", cls: "text-red-700" },
    { n: s.duplicates, label: s.duplicates === 1 ? "ya cargado" : "ya cargados", cls: "text-muted" },
    { n: s.inProgress, label: "en proceso", cls: "text-blue-700" },
  ].filter((p) => p.n > 0);
  return (
    <p className="text-[13px] text-muted">
      <span className="font-medium text-ink">
        {s.total} documento{s.total === 1 ? "" : "s"}
      </span>
      {parts.map((p) => (
        <span key={p.label}>
          {" · "}
          <span className={p.cls}>
            {p.n} {p.label}
          </span>
        </span>
      ))}
    </p>
  );
}
