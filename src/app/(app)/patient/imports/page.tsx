import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, FolderInput, Plus } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Button, ButtonLink } from "@/components/ui/button";
import { importFromConnectorAction } from "@/features/imports/actions";
import { availableConnectors } from "@/server/connectors/mock-lab";
import { EmptyState } from "@/components/ui/empty-state";
import { SummaryLine } from "@/features/imports/components/summary-line";
import { listImportBatches } from "@/server/imports/service";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Importaciones" };

export default async function ImportsPage() {
  const { patientId, person } = await requirePatient();
  const connectors = availableConnectors().map((c) => ({ id: c.id, displayName: c.displayName }));
  const batches = await listImportBatches(patientId);
  return (
    <>
      <PageHeader
        title="Importar estudios"
        description="Cargá muchos estudios de una vez. Cada archivo se procesa por separado y después revisás lo que encontramos."
        action={
          <ButtonLink href="/patient/imports/new">
            <Plus className="size-4" /> Nueva importación
          </ButtonLink>
        }
      />
      {batches.length === 0 ? (
        <Card>
          <EmptyState icon={FolderInput} title="Todavía no hiciste importaciones" description="Elegí o arrastrá 10, 20 o 50 documentos y Vitalia los ordena por vos." action={<ButtonLink href="/patient/imports/new">Importar estudios</ButtonLink>} compact />
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {batches.map((b) => (
              <li key={b.id}>
                <Link href={`/patient/imports/${b.id}`} className="flex items-center gap-3 px-4 py-3.5 hover:bg-canvas sm:px-5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 ring-1 ring-brand-100 ring-inset">
                    <FolderInput className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">Importación {b.createdAt.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "numeric" })}</span>
                    <SummaryLine s={b.summary} />
                  </span>
                  <ChevronRight className="size-4 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {connectors.length && person.caps.has("edit") ? (
        <Card className="mt-5 p-5" data-testid="connectors">
          <p className="text-sm font-semibold text-ink">Conectar con una institución <span className="ml-1 rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-800">Experimental · simulado</span></p>
          <p className="mt-1 text-[13px] text-muted">Todavía no hay integraciones reales con laboratorios ni hospitales. Este conector simulado muestra cómo llegaría la información: con su institución de origen, su identificador y su versión, y siempre pendiente de tu revisión.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {connectors.map((c) => (
              <form key={c.id} action={importFromConnectorAction}>
                <input type="hidden" name="connectorId" value={c.id} />
                <Button type="submit" size="sm" variant="secondary">
                  Traer de {c.displayName}
                </Button>
              </form>
            ))}
          </div>
        </Card>
      ) : null}
    </>
  );
}
