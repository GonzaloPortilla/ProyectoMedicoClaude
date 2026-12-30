import type { Metadata } from "next";
import Link from "next/link";
import { Bell, BellRing, CheckCheck, FileCheck2, FolderInput, KeyRound, TimerReset, UserRoundPlus } from "lucide-react";
import type { NotificationType } from "@/generated/prisma/enums";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SubmitButton } from "@/components/ui/submit-button";
import { markNotificationsReadAction, openNotificationAction } from "@/features/notifications/actions";
import { requireUser } from "@/server/auth/dal";
import { listNotifications } from "@/server/notifications/notify";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Notificaciones" };

const ICONS: Record<NotificationType, typeof Bell> = {
  ACCESS_REQUEST: UserRoundPlus,
  DOCUMENT_PROCESSED: FileCheck2,
  RESULTS_TO_REVIEW: FileCheck2,
  ACCESS_EXPIRING: TimerReset,
  REMINDER: BellRing,
  IMPORT_FINISHED: FolderInput,
};

const fmt = (d: Date) => d.toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default async function NotificationsPage() {
  const user = await requireUser();
  const items = await listNotifications(user.id, 100);
  const unread = items.filter((n) => !n.readAt);

  return (
    <>
      <PageHeader
        title="Notificaciones"
        description="Avisos de tu cuenta: recordatorios, accesos y estudios procesados."
        action={
          unread.length ? (
            <form action={markNotificationsReadAction}>
              <input type="hidden" name="all" value="1" />
              <SubmitButton variant="secondary" size="sm" pendingLabel="Marcando…">
                <CheckCheck className="size-4" /> Marcar todo como leído
              </SubmitButton>
            </form>
          ) : null
        }
      />
      <p className="mb-4 text-[13px] text-muted">
        <KeyRound className="mr-1 inline size-3.5" />
        Elegí qué avisos recibir en <Link href="/settings/notifications" className="font-medium text-brand-700 hover:underline">Preferencias</Link>.
      </p>
      {items.length === 0 ? (
        <Card>
          <EmptyState icon={Bell} title="No tenés notificaciones" description="Te vamos a avisar cuando un estudio termine de procesarse, cuando un médico pida acceso o cuando llegue un recordatorio." compact />
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {items.map((n) => {
              const Icon = ICONS[n.type];
              const body = (
                <>
                  <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset", n.readAt ? "bg-canvas text-muted ring-line" : "bg-brand-50 text-brand-700 ring-brand-100")}>
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-sm", n.readAt ? "text-ink-soft" : "font-semibold text-ink")}>{n.title}</span>
                    {n.body ? <span className="block text-[13px] text-muted">{n.body}</span> : null}
                    <span className="mt-0.5 block text-[12px] text-muted">{fmt(n.createdAt)}</span>
                  </span>
                  {!n.readAt ? <span aria-label="Sin leer" className="mt-2 size-2 shrink-0 rounded-full bg-brand-600" /> : null}
                </>
              );
              return (
                <li key={n.id}>
                  {n.href ? (
                    <form action={openNotificationAction}>
                      <input type="hidden" name="id" value={n.id} />
                      <button type="submit" className="flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-canvas sm:px-5">
                        {body}
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-start gap-3 px-4 py-3.5 sm:px-5">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
