import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Download, Eye, EyeOff, Lock, ShieldCheck, UserRoundCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DoctorIdentity } from "@/features/access/components/doctor-identity";
import { formatDateTime } from "@/features/access/format";
import { requireUser } from "@/server/auth/dal";
import { listGrantsForPatient } from "@/server/access/requests";
import { sweepExpiredGrants } from "@/server/access/expiry";
import { db } from "@/server/db";
import { Alert } from "@/components/ui/alert";
import { requirePatient } from "@/server/patient/context";
import { cancelAccountDeletionAction } from "@/features/settings/actions";
import { DeleteAccountForm } from "@/features/settings/components/delete-account-form";
import { DELETION_GRACE_DAYS } from "@/server/privacy/deletion";

export const metadata: Metadata = { title: "Privacidad" };

const PRINCIPLES = [
  { Icon: Lock, title: "Privado por defecto", text: "Nadie ve tu información médica salvo vos. Ningún médico puede buscarte." },
  { Icon: UserRoundCheck, title: "Acceso sólo con tu autorización", text: "Elegís qué compartir, con quién y por cuánto tiempo. Podés revocarlo cuando quieras." },
  { Icon: EyeOff, title: "Lo mínimo indispensable", text: "Los médicos no ven tus datos de contacto. Las fotos se guardan sin ubicación GPS." },
  { Icon: Eye, title: "Todo queda registrado", text: "Cada acceso a tu información queda en tu registro de actividad y no se puede borrar." },
];

const EXPORTS = [
  { format: "zip", title: "Paquete completo (ZIP)", text: "Documentos originales, informes, datos estructurados, línea de tiempo, resumen en PDF y una exportación FHIR experimental.", cta: "Descargar ZIP" },
  { format: "pdf", title: "Resumen legible (PDF)", text: "Tu historia resumida para leer, imprimir o llevar a una consulta.", cta: "Descargar PDF" },
  { format: "json", title: "Datos estructurados (JSON)", text: "Toda la información en un formato abierto, para llevarla a otro sistema.", cta: "Descargar JSON" },
] as const;

export default async function SettingsPrivacyPage() {
  const user = await requireUser();
  const isPatient = user.roles.includes("PATIENT");
  const isAdmin = user.roles.includes("ADMIN");
  // Pacientes: la persona ACTIVA (la propia o una a cargo).
  const ctx = isPatient ? await requirePatient() : null;
  const patient = ctx ? { id: ctx.patientId } : null;
  const canExport = !!ctx?.person.caps.has("manage");
  const exportName = ctx && !ctx.person.own ? `${ctx.person.firstName} ${ctx.person.lastName}` : null;
  const deletion = await db.user.findUnique({ where: { id: user.id }, select: { deletionScheduledFor: true } });
  if (patient) await sweepExpiredGrants();
  const grants = patient ? await listGrantsForPatient(patient.id) : null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PRINCIPLES.map(({ Icon, title, text }) => (
          <Card key={title} className="flex gap-3 p-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-100 ring-inset">
              <Icon className="size-4" />
            </span>
            <div>
              <p className="text-sm font-semibold text-ink">{title}</p>
              <p className="text-[13px] text-muted">{text}</p>
            </div>
          </Card>
        ))}
      </div>

      {grants ? (
        <Card>
          <CardHeader
            title="Médicos con acceso a tu información"
            action={
              <Link href="/patient/doctors" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:text-brand-900">
                Gestionar <ChevronRight className="size-4" />
              </Link>
            }
          />
          <CardBody>
            {grants.active.length === 0 ? (
              <p className="text-sm text-muted">Ningún profesional tiene acceso en este momento.</p>
            ) : (
              <ul className="divide-y divide-line">
                {grants.active.map((g) => (
                  <li key={g.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                    <DoctorIdentity doctor={g.doctor} />
                    <Badge tone="brand">{g.expiresAt ? `Hasta ${formatDateTime(g.expiresAt)}` : "Sin vencimiento"}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Qué puede ver el equipo de administración" />
        <CardBody>
          <ul className="space-y-2 text-sm text-ink-soft">
            <li className="flex gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600" /> Puede ver tu nombre, email, roles y fecha de alta para gestionar cuentas y verificar profesionales.
            </li>
            <li className="flex gap-2">
              <EyeOff className="mt-0.5 size-4 shrink-0 text-brand-600" /> No puede ver tu información médica, tus estudios ni tus archivos: el sistema no le da acceso.
            </li>
          </ul>
        </CardBody>
      </Card>

      <Card id="tus-datos">
        <CardHeader
          title={exportName ? `Descargar la información de ${exportName}` : "Descargar mi información"}
          description="Tus datos son tuyos. Llevalos donde quieras, en formatos abiertos, sin pedir permiso a nadie."
        />
        <CardBody className="space-y-4">
          {canExport ? (
            <div className="grid gap-3 sm:grid-cols-3">
              {EXPORTS.map((x) => (
                <form key={x.format} method="post" action="/api/export" className="flex flex-col gap-2 rounded-xl p-4 ring-1 ring-line ring-inset">
                  <input type="hidden" name="format" value={x.format} />
                  <p className="text-sm font-semibold text-ink">{x.title}</p>
                  <p className="flex-1 text-[13px] text-muted">{x.text}</p>
                  <Button type="submit" variant={x.format === "zip" ? "primary" : "secondary"} size="sm">
                    <Download className="size-4" /> {x.cta}
                  </Button>
                </form>
              ))}
            </div>
          ) : isPatient ? (
            <p className="text-sm text-muted">Para exportar la información de este perfil necesitás permiso de gestión.</p>
          ) : (
            <form method="post" action="/api/export">
              <input type="hidden" name="format" value="json" />
              <Button type="submit" variant="secondary">
                <Download className="size-4" /> Descargar los datos de mi cuenta (JSON)
              </Button>
            </form>
          )}
          <p className="text-[13px] text-muted">Cada descarga queda registrada en tu actividad. El paquete se genera en el momento y no queda guardado en Vitalia.</p>
        </CardBody>
      </Card>

      <Card id="eliminar-cuenta">
        <CardHeader title="Eliminar mi cuenta" description="Pensado para que no pierdas nada por error y para no borrar lo que la ley obliga a conservar." />
        <CardBody className="space-y-4 text-sm text-ink-soft">
          {deletion?.deletionScheduledFor ? (
            <>
              <Alert tone="error">
                Pediste eliminar tu cuenta. Se eliminará el <strong>{formatDateTime(deletion.deletionScheduledFor)}</strong>. Hasta entonces podés seguir usándola, descargar tu información o cancelar.
              </Alert>
              <form action={cancelAccountDeletionAction}>
                <Button type="submit" variant="secondary">
                  Cancelar la eliminación
                </Button>
              </form>
            </>
          ) : (
            <>
              <ul className="list-disc space-y-1 pl-5">
                <li>Tenés {DELETION_GRACE_DAYS} días para arrepentirte. Te recomendamos descargar tu información antes.</li>
                <li>Al pedirla, se cortan de inmediato los accesos de médicos, los enlaces compartidos y el QR de emergencia.</li>
                <li>Se elimina lo que cargaste vos: estudios, archivos, medicación, alergias, agenda, mediciones y recordatorios.</li>
                <li>Los informes firmados por profesionales se conservan en custodia (la ley obliga a conservarlos), sin acceso desde la app.</li>
                <li>El registro de auditoría se conserva: no contiene datos clínicos y no se puede alterar.</li>
                <li>Si sos la única persona que administra a alguien a cargo, primero tenés que sumar otro responsable.</li>
              </ul>
              {isAdmin ? <p>Las cuentas de administración se dan de baja con el procedimiento interno.</p> : <DeleteAccountForm />}
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
