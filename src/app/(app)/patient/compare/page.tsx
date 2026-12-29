import type { Metadata } from "next";
import Link from "next/link";
import { Columns2, Info } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { compareRecords, listComparableRecords } from "@/server/assistant/compare";
import { requirePatient } from "@/server/patient/context";
import { audit } from "@/server/audit/log";
import { requestContext } from "@/server/audit/request";

export const metadata: Metadata = { title: "Comparar estudios" };

const dateFmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const selectCls = "block h-11 w-full rounded-xl border border-line-strong bg-surface px-3.5 text-[15px] shadow-card focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15 focus:outline-none sm:text-sm";

export default async function ComparePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, patientId } = await requirePatient();
  const sp = await searchParams;
  const records = await listComparableRecords(patientId);
  const a = typeof sp.a === "string" ? sp.a : (records[1]?.id ?? "");
  const b = typeof sp.b === "string" ? sp.b : (records[0]?.id ?? "");
  const asked = typeof sp.a === "string" && typeof sp.b === "string";
  const result = asked ? await compareRecords(patientId, a, b) : null;
  if (result) {
    await audit(
      { action: "RECORDS_COMPARED", actorType: "PATIENT", actorUserId: user.id, subjectPatientId: patientId, resourceType: "MEDICAL_RECORD", resourceId: result.second.id, metadata: { resultCount: result.rows.length } },
      await requestContext(),
    );
  }

  if (records.length < 2) {
    return (
      <>
        <PageHeader title="Comparar estudios" description="Poné dos análisis lado a lado, con los parámetros que tienen en común." />
        <Card>
          <EmptyState icon={Columns2} title="Necesitás al menos dos estudios con resultados confirmados" description="Subí tus análisis y confirmá los resultados detectados. Después vas a poder compararlos acá." action={<ButtonLink href="/patient/documents/new" size="sm">Subir un estudio</ButtonLink>} />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Comparar estudios" description="Poné dos análisis lado a lado. Se muestran sólo los parámetros equivalentes, sin interpretar los cambios." />
      <Card className="mb-6">
        <CardBody>
          <form className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_auto_1fr_auto]">
            <label className="block space-y-1.5">
              <span className="text-[13px] font-medium text-ink-soft">Estudio</span>
              <select name="a" defaultValue={a} className={selectCls}>
                {records.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title} · {dateFmt.format(r.occurredOn)}
                  </option>
                ))}
              </select>
            </label>
            <span className="pb-3 text-center text-sm font-medium text-muted">vs</span>
            <label className="block space-y-1.5">
              <span className="text-[13px] font-medium text-ink-soft">Otro estudio</span>
              <select name="b" defaultValue={b} className={selectCls}>
                {records.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title} · {dateFmt.format(r.occurredOn)}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit">Comparar</Button>
          </form>
        </CardBody>
      </Card>

      {asked && a === b ? <p className="text-sm text-muted">Elegí dos estudios distintos.</p> : null}
      {asked && a !== b && !result ? <p className="text-sm text-muted">No encontramos esos estudios.</p> : null}

      {result ? (
        <Card>
          <CardBody className="sm:p-6">
            {result.rows.length === 0 ? (
              <p className="text-sm text-muted">Estos estudios no tienen parámetros en común.</p>
            ) : (
              <div className="-mx-5 overflow-x-auto sm:-mx-6">
                <table className="w-full min-w-[520px] text-left text-sm">
                  <caption className="sr-only">Parámetros equivalentes de los dos estudios</caption>
                  <thead>
                    <tr className="border-b border-line align-bottom text-xs text-muted">
                      <th scope="col" className="py-2 pr-3 pl-5 font-medium sm:pl-6">Parámetro</th>
                      {[result.first, result.second].map((r) => (
                        <th key={r.id} scope="col" className="px-3 py-2 font-medium">
                          <Link href={`/patient/documents/${r.id}`} className="block font-semibold text-ink hover:underline">
                            {r.title}
                          </Link>
                          <span className="block">{[dateFmt.format(r.occurredOn), r.institution].filter(Boolean).join(" · ")}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {result.rows.map((row) => (
                      <tr key={row.key} className="align-top">
                        <th scope="row" className="py-3 pr-3 pl-5 font-medium text-ink sm:pl-6">
                          {row.name}
                          {row.a.originalName !== row.name ? <span className="block text-xs font-normal text-muted">En los informes: «{row.a.originalName}»</span> : null}
                          {row.refsDiffer ? <span className="mt-0.5 block text-xs font-normal text-amber-800">Rangos de referencia distintos entre laboratorios.</span> : null}
                        </th>
                        {[row.a, row.b].map((v, i) => (
                          <td key={i} className="px-3 py-3">
                            <span className="font-semibold text-ink tabular-nums">{v.valueText}</span>
                            {v.unit ? <span className="ml-1 text-muted">{v.unit}</span> : null}
                            {v.reference ? <span className="mt-0.5 block text-xs text-muted">Ref.: {v.reference}</span> : null}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {result.differentInstitution ? (
              <p className="mt-4 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200/70 ring-inset">
                Los estudios son de instituciones distintas: el método de medición y los rangos de referencia pueden variar.
              </p>
            ) : null}
            {result.uncertain.length ? (
              <div className="mt-4 border-t border-line pt-4">
                <h3 className="text-sm font-semibold text-ink">No comparables directamente</h3>
                <p className="mt-0.5 text-xs text-muted">Corresponden al mismo indicador, pero con diferencias que impiden asegurar que sean equivalentes (por ejemplo, otra muestra, otro método u otra unidad). Se muestran por separado, sin compararlos.</p>
                <ul className="mt-3 space-y-2">
                  {result.uncertain.map((u) => (
                    <li key={u.key} className="rounded-xl bg-canvas/70 p-3 text-sm ring-1 ring-line ring-inset">
                      <p className="font-medium text-ink">{u.name}</p>
                      <p className="text-xs text-amber-800">{[u.reasons.includes("names") ? "Figura con nombres distintos en cada informe" : null, u.reasons.includes("units") ? "Unidades distintas" : null].filter(Boolean).join(" · ")}</p>
                      <div className="mt-1 grid grid-cols-1 gap-1 text-[13px] text-ink-soft sm:grid-cols-2">
                        {[{ r: result.first, v: u.a }, { r: result.second, v: u.b }].map(({ r, v }) => (
                          <p key={r.id}>
                            «{v.originalName}»: <span className="font-semibold text-ink tabular-nums">{v.valueText}</span>
                            {v.unit ? ` ${v.unit}` : ""} <span className="text-muted">({dateFmt.format(r.occurredOn)})</span>
                          </p>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {result.onlyFirst || result.onlySecond ? (
              <p className="mt-4 text-xs text-muted">
                Hay parámetros que figuran en uno solo de los estudios ({result.onlyFirst} en el primero y {result.onlySecond} en el segundo): no se muestran porque no tienen con qué compararse.
              </p>
            ) : null}
            <p className="mt-4 flex items-start gap-2 border-t border-line pt-4 text-xs text-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden /> Esta comparación no interpreta los cambios. Los rangos de referencia los informa cada laboratorio y pueden variar según la metodología; consultá cualquier duda con un profesional.
            </p>
          </CardBody>
        </Card>
      ) : null}
    </>
  );
}
