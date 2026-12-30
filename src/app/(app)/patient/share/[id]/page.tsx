import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ChevronRight, Eye } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { RevokeShareButton } from "@/features/sharing/components/revoke-share-button";
import { sharedLabels, shortDateTime } from "@/features/sharing/format";
import { getShareLink, listShareActivity } from "@/server/sharing/links";
import { qrDataUrl } from "@/server/sharing/qr";
import { listActiveCategories } from "@/server/medical/records";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Acceso compartido" };

export default async function SharePage({ params }: { params: Promise<{ id: string }> }) {
  const { patientId } = await requirePatient("share");
  const { id } = await params;
  // Filtra por el paciente de la sesión: el acceso de otro paciente responde 404.
  const link = await getShareLink(patientId, id);
  if (!link) notFound();
  const [activity, categories] = await Promise.all([listShareActivity(patientId, link.id), listActiveCategories()]);
  const names = new Map(categories.map((c) => [c.slug, c.name]));
  const qr = link.url ? await qrDataUrl(link.url) : null;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-1">
            <Link href="/patient/share" className="hover:text-ink">
              Accesos compartidos
            </Link>
            <ChevronRight className="size-3.5" /> Detalle
          </span>
        }
        title={link.label ?? "Acceso médico temporal"}
        description={`Compartido: ${sharedLabels(link.resources, names).join(", ")}`}
        action={link.status === "active" ? <RevokeShareButton id={link.id} /> : undefined}
      />
      <Card className="mb-5">
        <CardBody className="sm:p-6">
          {link.url && qr ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-start">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el servidor */}
              <img src={qr} alt="Código QR del acceso temporal" className="mx-auto size-[180px] rounded-xl bg-white p-2 ring-1 ring-line" />
              <div className="min-w-0 space-y-2 text-sm">
                <p className="font-medium text-ink">Vigente hasta {shortDateTime(link.expiresAt)}</p>
                <input readOnly value={link.url} aria-label="Enlace del acceso" className="h-10 w-full truncate rounded-xl border border-line-strong bg-canvas px-3 font-mono text-xs" />
                <p className="text-xs text-muted">{link.hasPin ? "Protegido con PIN (por seguridad, el PIN no se vuelve a mostrar)." : "Sin PIN: cualquiera con el enlace puede verlo mientras esté vigente."} El QR sólo contiene el enlace.</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-soft">
              {link.status === "revoked" ? `Revocado ${link.revokedAt ? `el ${shortDateTime(link.revokedAt)}` : ""}.` : `Venció el ${shortDateTime(link.expiresAt)}.`} El enlace y sus documentos ya no funcionan.
            </p>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Actividad de este acceso" description="Cada apertura, vista y documento abierto queda registrado." />
        <CardBody>
          {activity.length === 0 ? (
            <p className="text-sm text-muted">Sin actividad.</p>
          ) : (
            <ul className="divide-y divide-line">
              {activity.map((a) => (
                <li key={a.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  {a.warning ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden /> : <Eye className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />}
                  <p className="min-w-0 flex-1 text-sm text-ink">{a.text}</p>
                  <span className="shrink-0 text-[13px] text-muted tabular-nums">{shortDateTime(a.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
