import type { Metadata } from "next";
import { Droplet, HeartPulse, Info, Phone, Pill, ShieldAlert, Siren, UserRound } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { Card, CardBody } from "@/components/ui/card";
import { BLOOD_TYPE_LABELS, SEVERITY_LABELS } from "@/features/health/config";
import { resolveEmergencyToken } from "@/server/sharing/emergency";
import { requestContext } from "@/server/audit/request";
import { limiters } from "@/server/auth/rate-limit";

export const metadata: Metadata = { title: "Ficha de emergencia", robots: { index: false, follow: false } };

function Section({ icon: Icon, title, children }: { icon: typeof Droplet; title: string; children: React.ReactNode }) {
  return (
    <div className="py-3.5 first:pt-0 last:pb-0">
      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-red-700/80 uppercase">
        <Icon className="size-3.5" aria-hidden /> {title}
      </p>
      <div className="text-[15px] text-ink">{children}</div>
    </div>
  );
}
const none = <span className="text-muted">Sin datos cargados</span>;

/**
 * Ficha pública del QR de emergencia. Sólo lo que el paciente eligió: nunca estudios,
 * historial, informes ni documentos. Cada apertura queda registrada para el paciente.
 */
export default async function PublicEmergencyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ctx = await requestContext();
  const allowed = limiters.publicLink.consume(`e:${ctx.ip}`).allowed;
  const data = allowed ? await resolveEmergencyToken(token, ctx) : null;

  return (
    <div className="min-h-dvh bg-canvas px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-lg">
        <div className="mb-4 flex items-center gap-2">
          <LogoMark />
          <span className="font-semibold text-ink">Vitalia</span>
        </div>
        {!data ? (
          <Card className="p-8 text-center">
            <h1 className="text-lg font-semibold text-ink">{allowed ? "Ficha no disponible" : "Demasiadas consultas"}</h1>
            <p className="mt-1 text-sm text-muted">{allowed ? "Este código QR no es válido o fue desactivado por su titular." : "Probá de nuevo en unos minutos."}</p>
          </Card>
        ) : (
          <Card className="overflow-hidden border-red-100">
            <div className="flex items-center gap-3 bg-gradient-to-r from-red-600 to-rose-600 px-5 py-4 text-white sm:px-6">
              <Siren className="size-6" aria-hidden />
              <div className="min-w-0">
                <h1 className="text-xs font-medium tracking-wide text-white/85 uppercase">Ficha de emergencia</h1>
                <p className="truncate text-lg font-semibold">{data.identity ? `${data.identity.name}${data.identity.age !== null ? ` · ${data.identity.age} años` : ""}` : "Titular no identificado"}</p>
              </div>
            </div>
            <CardBody className="divide-y divide-line">
              {data.identity ? null : (
                <Section icon={UserRound} title="Identidad">
                  <span className="text-muted">El titular eligió no mostrar su nombre.</span>
                </Section>
              )}
              {data.bloodType !== undefined ? (
                <Section icon={Droplet} title="Grupo sanguíneo">
                  {data.bloodType ? <span className="text-3xl font-semibold">{BLOOD_TYPE_LABELS[data.bloodType as keyof typeof BLOOD_TYPE_LABELS]}</span> : none}
                </Section>
              ) : null}
              {data.allergies ? (
                <Section icon={ShieldAlert} title="Alergias">
                  {data.allergies.length ? (
                    <ul className="space-y-1">
                      {data.allergies.map((a, i) => (
                        <li key={i}>
                          <span className="font-semibold">{a.name}</span>
                          {a.severity !== "UNKNOWN" ? <span className="text-muted"> · {SEVERITY_LABELS[a.severity as keyof typeof SEVERITY_LABELS]}</span> : null}
                          {a.reaction ? <span className="text-muted"> · {a.reaction}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    none
                  )}
                </Section>
              ) : null}
              {data.conditions ? <Section icon={HeartPulse} title="Condiciones importantes">{data.conditions.length ? data.conditions.join(", ") : none}</Section> : null}
              {data.medications ? (
                <Section icon={Pill} title="Medicación">
                  {data.medications.length ? (
                    <ul className="space-y-1">
                      {data.medications.map((m, i) => (
                        <li key={i}>
                          <span className="font-semibold">{m.name}</span>
                          {m.detail ? <span className="text-muted"> · {m.detail}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    none
                  )}
                </Section>
              ) : null}
              {data.contacts ? (
                <Section icon={Phone} title="Contactos de emergencia">
                  {data.contacts.length ? (
                    <ul className="space-y-1">
                      {data.contacts.map((c, i) => (
                        <li key={i}>
                          <span className="font-semibold">{c.name}</span>
                          {c.relationship ? <span className="text-muted"> · {c.relationship}</span> : null} ·{" "}
                          <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="font-medium text-brand-700 underline">
                            {c.phone}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    none
                  )}
                </Section>
              ) : null}
              {data.notes ? (
                <Section icon={Info} title="Información adicional">
                  <span className="whitespace-pre-line">{data.notes}</span>
                </Section>
              ) : null}
            </CardBody>
          </Card>
        )}
        <p className="mt-4 text-center text-xs text-muted">Información declarada por el titular. Ante una urgencia, llamá al servicio de emergencias.</p>
      </div>
    </div>
  );
}
