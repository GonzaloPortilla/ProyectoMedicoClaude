import { Clock, Link2Off, ShieldX } from "lucide-react";
import { Card } from "@/components/ui/card";

const TEXT = {
  invalid: { icon: Link2Off, title: "Enlace no válido", body: "Revisá que el enlace esté completo o pedile al paciente uno nuevo." },
  expired: { icon: Clock, title: "Este acceso venció", body: "El acceso temporal ya no está disponible. Si lo necesitás, pedile al paciente que comparta uno nuevo." },
  revoked: { icon: ShieldX, title: "El paciente revocó este acceso", body: "La información ya no está disponible desde este enlace." },
} as const;

export function GuestStatus({ status }: { status: keyof typeof TEXT }) {
  const t = TEXT[status];
  return (
    <Card className="mx-auto max-w-md p-8 text-center">
      <span className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-ink/[0.05] text-muted">
        <t.icon className="size-6" aria-hidden />
      </span>
      <h1 className="text-lg font-semibold text-ink">{t.title}</h1>
      <p className="mt-1 text-sm text-muted">{t.body}</p>
    </Card>
  );
}

const fmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Argentina/Buenos_Aires" });

/** "18/11/2026 — 18:30" en hora argentina. */
export function formatValidUntil(d: Date) {
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.day}/${parts.month}/${parts.year} — ${parts.hour}:${parts.minute}`;
}
