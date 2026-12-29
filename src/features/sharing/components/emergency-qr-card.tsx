import { QrCode, RefreshCw, ShieldOff, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { emergencyQrAction } from "@/features/sharing/actions";
import { EmergencyQrConfirm } from "@/features/sharing/components/emergency-qr-confirm";

const WARNING = "Cualquier persona que tenga acceso a este QR podrá visualizar la información que selecciones.";

/** QR de emergencia: opcional, se activa sólo con una confirmación explícita. */
export function EmergencyQrCard({ enabled, url, qr }: { enabled: boolean; url: string | null; qr: string | null }) {
  return (
    <Card id="qr" className="scroll-mt-24">
      <CardHeader title="QR de emergencia" description="Opcional. Para llevar en la billetera, el celular o una pulsera." />
      <CardBody>
        <p className="mb-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200/70 ring-inset">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {WARNING} Nunca muestra estudios, historial, informes ni documentos.
        </p>
        {enabled && url && qr ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[170px_minmax(0,1fr)] sm:items-start">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el servidor */}
              <img src={qr} alt="Código QR de emergencia" className="mx-auto size-[170px] rounded-xl bg-white p-2 ring-1 ring-line" />
              <div className="min-w-0 space-y-2 text-sm">
                <p className="font-medium text-brand-800">Activado</p>
                <input readOnly value={url} aria-label="Enlace del QR de emergencia" className="h-10 w-full truncate rounded-xl border border-line-strong bg-canvas px-3 font-mono text-xs" />
                <p className="text-xs text-muted">El QR sólo contiene este enlace. Si lo perdiste o lo compartiste por error, regeneralo: el anterior deja de funcionar.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <EmergencyQrConfirm
                action="regenerate"
                title="¿Regenerar el QR de emergencia?"
                description="Se crea un QR nuevo y el anterior deja de funcionar de inmediato (también si está impreso)."
                confirmLabel="Regenerar QR"
                trigger={
                  <>
                    <RefreshCw className="size-3.5" /> Regenerar QR
                  </>
                }
              />
              <EmergencyQrConfirm
                action="disable"
                title="¿Desactivar el QR de emergencia?"
                description="Nadie va a poder ver tu ficha con el QR. Si lo volvés a activar, se genera uno nuevo."
                confirmLabel="Desactivar"
                trigger={
                  <>
                    <ShieldOff className="size-3.5" /> Desactivar
                  </>
                }
              />
            </div>
          </div>
        ) : (
          <form action={emergencyQrAction} className="space-y-3">
            <input type="hidden" name="action" value="enable" />
            <label className="flex cursor-pointer items-start gap-3 rounded-xl px-1 py-1 text-sm text-ink">
              <input type="checkbox" name="confirm" required className="mt-0.5 size-4 accent-brand-600" />
              <span>Entiendo que cualquier persona con este QR va a poder ver la información que elegí para mi ficha de emergencia.</span>
            </label>
            <Button type="submit" variant="secondary">
              <QrCode className="size-4" /> Activar QR de emergencia
            </Button>
            <p className="text-xs text-muted">Está desactivado. Nunca se activa automáticamente.</p>
          </form>
        )}
      </CardBody>
    </Card>
  );
}
