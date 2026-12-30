"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, BadgeCheck, Bell, BellRing, CalendarDays, FolderInput, Gauge, Pill, CalendarClock, Settings, FileText, ClipboardList, Columns2, Link2, HeartPulse, House, LayoutDashboard, LineChart, MessageCircleQuestion, Star, Search, Siren, Stethoscope, UserRound, UserRoundCheck, Users, Building2, UsersRound } from "lucide-react";
import type { NavIcon, NavItem, NavSection } from "@/components/shell/nav-config";
import { cn } from "@/lib/utils";

export const NAV_ICONS: Record<NavIcon, typeof House> = {
  home: House,
  profile: UserRound,
  doctor: Stethoscope,
  overview: LayoutDashboard,
  users: Users,
  verify: BadgeCheck,
  health: HeartPulse,
  documents: FileText,
  history: CalendarClock,
  emergency: Siren,
  search: Search,
  doctors: UserRoundCheck,
  activity: Activity,
  settings: Settings,
  evolution: LineChart,
  ask: MessageCircleQuestion,
  summary: ClipboardList,
  compare: Columns2,
  highlights: Star,
  share: Link2,
  medications: Pill,
  reminders: BellRing,
  calendar: CalendarDays,
  metrics: Gauge,
  imports: FolderInput,
  notifications: Bell,
  family: UsersRound,
  organizations: Building2,
};

export function useIsActive() {
  const pathname = usePathname();
  return (item: NavItem) => {
    if (item.exclude?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
    return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
  };
}

export function SidebarNav({ sections, badges = {} }: { sections: NavSection[]; badges?: Partial<Record<NonNullable<NavItem["badge"]>, number>> }) {
  const isActive = useIsActive();
  return (
    <nav aria-label="Navegación principal" className="space-y-6">
      {sections.map((section) => (
        <div key={section.key}>
          {sections.length > 1 ? <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-muted uppercase">{section.title}</p> : null}
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const Icon = NAV_ICONS[item.icon];
              const active = isActive(item);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors",
                      active ? "bg-surface text-ink shadow-card ring-1 ring-line" : "text-ink-soft hover:bg-ink/[0.04] hover:text-ink",
                    )}
                  >
                    <Icon className={cn("size-4", active ? "text-brand-600" : "text-muted")} />
                    {item.label}
                    {item.badge && badges[item.badge] ? (
                      <span className="ml-auto min-w-5 rounded-full bg-brand-600 px-1.5 text-center text-[11px] leading-5 font-semibold text-white tabular-nums" aria-label={`${badges[item.badge]} sin leer`}>
                        {badges[item.badge]! > 99 ? "99+" : badges[item.badge]}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
