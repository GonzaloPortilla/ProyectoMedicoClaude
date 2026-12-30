import { Logo } from "@/components/logo";
import { NAV_SECTIONS } from "@/components/shell/nav-config";
import { SidebarNav } from "@/components/shell/nav-links";
import { MobileTabBar } from "@/components/shell/mobile-nav";
import { ROLE_LABELS, sortRoles } from "@/server/auth/roles";
import Link from "next/link";
import { Avatar, UserCard } from "@/components/shell/user-card";
import { requireUser } from "@/server/auth/dal";
import { hasRole } from "@/server/auth/roles";
import { fullName } from "@/lib/utils";
import { Bell } from "lucide-react";
import { unreadCount } from "@/server/notifications/notify";
import { requirePatient, listAccountPersons } from "@/server/patient/context";
import { personName } from "@/server/persons/access";
import { PersonSwitcher, type SwitcherPerson } from "@/features/family/components/person-switcher";
import { PersonFormGuard } from "@/features/family/components/person-form-guard";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Todo lo que está bajo (app) requiere sesión válida (verificada contra la base).
  const user = await requireUser();
  const sections = NAV_SECTIONS.filter((s) => !s.role || hasRole(user.roles, s.role));
  const unread = await unreadCount(user.id);
  // Fase 10: persona activa (propia o a cargo), siempre visible para pacientes.
  const patientCtx = hasRole(user.roles, "PATIENT") ? await requirePatient() : null;
  const persons: SwitcherPerson[] = patientCtx ? (await listAccountPersons(user.id)).map((p) => ({ patientId: p.patientId, name: personName(p), own: p.own })) : [];
  const viewingDependent = patientCtx && !patientCtx.person.own ? personName(patientCtx.person) : null;

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[256px_minmax(0,1fr)]">
      <a href="#contenido" className="skip-link">
        Saltar al contenido
      </a>
      {/* Sidebar (desktop) */}
      <aside className="sticky top-0 hidden h-dvh print:hidden flex-col border-r border-line bg-canvas px-3 py-5 lg:flex">
        <div className="px-3 pb-6">
          <Logo href="/dashboard" />
        </div>
        {patientCtx ? (
          <div className="px-1 pb-4">
            <PersonSwitcher persons={persons} activeId={patientCtx.patientId} />
          </div>
        ) : null}
        <div className="flex-1 overflow-y-auto">
          <SidebarNav sections={sections} badges={{ notifications: unread }} />
        </div>
        <div className="border-t border-line pt-3">
          <UserCard user={user} />
        </div>
      </aside>

      {/* Header (mobile) */}
      <header className="sticky top-0 z-20 flex print:hidden items-center justify-between border-b border-line/70 bg-canvas/85 px-4 py-3 backdrop-blur-xl lg:hidden">
        <Logo href="/dashboard" />
        <div className="flex items-center gap-2">
          {patientCtx && persons.length > 1 ? <PersonSwitcher persons={persons} activeId={patientCtx.patientId} compact /> : null}
          <Link href="/notifications" aria-label={unread ? `Notificaciones: ${unread} sin leer` : "Notificaciones"} className="relative flex size-9 items-center justify-center rounded-full text-ink-soft hover:bg-ink/[0.04]">
            <Bell className="size-5" />
            {unread ? <span className="absolute top-1 right-1 size-2.5 rounded-full bg-brand-600 ring-2 ring-canvas" /> : null}
          </Link>
          <Link href="/settings" aria-label="Configuración de la cuenta" className="rounded-full">
            <Avatar user={user} className="size-9 text-xs" />
          </Link>
        </div>
      </header>

      <main id="contenido" tabIndex={-1} className="min-w-0 px-4 pt-6 pb-28 outline-none sm:px-6 lg:px-12 lg:py-12 print:p-0">
        <div className="mx-auto w-full max-w-5xl">
          {viewingDependent ? (
            <div role="status" data-testid="dependent-banner" className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-violet-50 px-4 py-2.5 text-sm text-violet-900 ring-1 ring-violet-200 ring-inset print:hidden">
              <strong>Estás viendo el perfil de {viewingDependent}.</strong>
              <span>Todo lo que cargues se guarda en su historia, no en la tuya.</span>
            </div>
          ) : null}
          {children}
        </div>
      </main>

      {patientCtx ? <PersonFormGuard patientId={patientCtx.patientId} /> : null}
      <div className="print:hidden">
        <MobileTabBar sections={sections} userName={fullName(user)} userLabel={sortRoles(user.roles).map((r) => ROLE_LABELS[r]).join(" · ")} />
      </div>
    </div>
  );
}
