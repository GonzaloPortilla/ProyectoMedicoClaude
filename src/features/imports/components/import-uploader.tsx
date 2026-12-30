"use client";

import { CheckCircle2, CircleAlert, CircleDashed, Copy, FileUp, Loader2, Trash2, UploadCloud } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { finishImportAction, startImportAction, uploadImportItemAction } from "@/features/imports/actions";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const MAX_FILES = 50;
const MAX_BYTES = 15 * 1024 * 1024;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

type Row = { file: File; state: "queued" | "uploading" | "uploaded" | "rejected" | "duplicate"; error?: string };

const sizeLabel = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);

/**
 * Selección o arrastre de muchos archivos. Se suben DE A UNO: cada archivo tiene su estado y un
 * error no detiene al resto. El análisis sigue en segundo plano (cola de trabajos).
 */
export function ImportUploader({ personId }: { personId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowDuplicates, setAllowDuplicates] = useState(false);

  const add = (files: FileList | File[]) => {
    setError(null);
    const list = Array.from(files);
    setRows((prev) => {
      const next = [...prev, ...list.map((file) => ({ file, state: "queued" as const }))];
      if (next.length > MAX_FILES) setError(`Podés importar hasta ${MAX_FILES} archivos por vez. Se tomaron los primeros ${MAX_FILES}.`);
      return next.slice(0, MAX_FILES);
    });
  };

  const done = rows.filter((r) => r.state !== "queued" && r.state !== "uploading").length;
  const current = rows.findIndex((r) => r.state === "uploading");

  async function start() {
    setBusy(true);
    setError(null);
    const started = await startImportAction({ files: rows.map((r) => ({ name: r.file.name, size: r.file.size })), allowDuplicates, person: personId });
    if (!started.ok) {
      setError(started.error);
      setBusy(false);
      return;
    }
    for (let i = 0; i < rows.length; i++) {
      const file = rows[i]!.file;
      setRows((xs) => xs.map((x, j) => (j === i ? { ...x, state: "uploading" } : x)));
      const fd = new FormData();
      fd.set("batchId", started.batchId);
      fd.set("__person", personId); // ver PersonFormGuard
      fd.set("position", String(i));
      fd.set("name", file.name);
      fd.set("size", String(file.size));
      if (file.size <= MAX_BYTES) fd.set("file", file);
      let state: Row["state"] = "rejected";
      let err: string | undefined;
      try {
        const r = await uploadImportItemAction(fd);
        state = r.status === "UPLOADED" ? "uploaded" : r.status === "DUPLICATE" ? "duplicate" : "rejected";
        err = r.error;
      } catch {
        // Falla de red o del servidor con ESTE archivo: se marca y se sigue con el próximo.
        err = "No se pudo enviar el archivo.";
      }
      setRows((xs) => xs.map((x, j) => (j === i ? { ...x, state, error: err } : x)));
    }
    await finishImportAction(started.batchId);
    router.push(`/patient/imports/${started.batchId}`);
  }

  return (
    <div className="space-y-4">
      {error ? <Alert tone="error">{error}</Alert> : null}
      {!busy ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            add(e.dataTransfer.files);
          }}
          className={cn("flex flex-col items-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors", dragging ? "border-brand-500 bg-brand-50/60" : "border-line-strong bg-canvas/50")}
        >
          <UploadCloud className="size-8 text-brand-600" aria-hidden />
          <p className="mt-3 text-[15px] font-semibold text-ink">Arrastrá tus estudios acá</p>
          <p className="mt-1 text-sm text-muted">PDF, JPG o PNG · hasta 15 MB cada uno · hasta {MAX_FILES} por vez</p>
          <Button type="button" variant="secondary" className="mt-4" onClick={() => input.current?.click()}>
            <FileUp className="size-4" /> Elegir archivos
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            aria-label="Elegir archivos para importar"
            onChange={(e) => {
              if (e.target.files) add(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <div className="rounded-xl bg-brand-50/60 px-4 py-3 ring-1 ring-brand-100 ring-inset" role="status" aria-live="polite">
          <p className="text-sm font-semibold text-ink">
            Subiendo {Math.min(done + 1, rows.length)} de {rows.length}
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white">
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(done / rows.length) * 100}%` }} />
          </div>
          <p className="mt-2 text-[13px] text-muted">No cierres esta pestaña hasta que termine la subida. El análisis sigue después en segundo plano.</p>
        </div>
      )}

      {rows.length ? (
        <>
          <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
            {rows.map((r, i) => (
              <li key={`${r.file.name}-${i}`} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <StateIcon state={r.state} active={i === current} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{r.file.name}</span>
                  <span className={cn("block text-[12px]", r.error ? "text-red-700" : "text-muted")}>{r.error ?? sizeLabel(r.file.size)}</span>
                </span>
                {!busy ? (
                  <button type="button" aria-label={`Quitar ${r.file.name}`} onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))} className="rounded p-1.5 text-muted hover:bg-canvas hover:text-ink">
                    <Trash2 className="size-4" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {!busy ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-[13px] text-ink-soft">
                <input type="checkbox" checked={allowDuplicates} onChange={(e) => setAllowDuplicates(e.target.checked)} className="size-4 accent-brand-600" />
                Importar también los archivos que ya estén cargados
              </label>
              <Button type="button" onClick={start}>
                Importar {rows.length} documento{rows.length === 1 ? "" : "s"}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function StateIcon({ state, active }: { state: Row["state"]; active: boolean }) {
  if (state === "uploading" || active) return <Loader2 className="size-4 shrink-0 animate-spin text-brand-600" aria-label="Subiendo" />;
  if (state === "uploaded") return <CheckCircle2 className="size-4 shrink-0 text-brand-600" aria-label="Subido" />;
  if (state === "duplicate") return <Copy className="size-4 shrink-0 text-amber-600" aria-label="Ya estaba cargado" />;
  if (state === "rejected") return <CircleAlert className="size-4 shrink-0 text-red-600" aria-label="Con error" />;
  return <CircleDashed className="size-4 shrink-0 text-muted" aria-label="En espera" />;
}
