import type { Role } from "@/generated/prisma/enums";

export type NavIcon = "home" | "profile" | "doctor" | "overview" | "users" | "verify" | "health" | "documents" | "history" | "emergency" | "search" | "doctors" | "activity" | "settings" | "evolution" | "ask" | "summary" | "compare" | "highlights" | "share" | "medications" | "reminders" | "calendar" | "metrics" | "imports" | "notifications" | "family" | "organizations";
/** `primary`: aparece en la barra inferior del celular (máx. 4); el resto va en "Más". */
export type NavItem = { href: string; label: string; icon: NavIcon; exact?: boolean; exclude?: string[]; primary?: boolean; badge?: "notifications" };
/** `role` ausente = sección visible para cualquier usuario autenticado. */
export type NavSection = { role?: Role; key: string; title: string; items: NavItem[] };

// Sólo controla qué enlaces se muestran: la autorización real está en cada layout/página.
export const NAV_SECTIONS: NavSection[] = [
  {
    role: "PATIENT",
    key: "patient",
    title: "Paciente",
    items: [
      { href: "/patient", label: "Inicio", icon: "home", exact: true, primary: true },
      { href: "/patient/health", label: "Mi salud", icon: "health", primary: true },
      { href: "/patient/medications", label: "Medicación", icon: "medications" },
      { href: "/patient/documents", label: "Estudios", icon: "documents", primary: true },
      { href: "/patient/history", label: "Historial", icon: "history" },
      { href: "/patient/evolution", label: "Evolución", icon: "evolution" },
      { href: "/patient/metrics", label: "Mis mediciones", icon: "metrics" },
      { href: "/patient/calendar", label: "Agenda", icon: "calendar" },
      { href: "/patient/ask", label: "Preguntar", icon: "ask" },
      { href: "/patient/doctors", label: "Mis médicos", icon: "doctors", primary: true },
      { href: "/patient/emergency", label: "Emergencia", icon: "emergency" },
      { href: "/patient/search", label: "Buscar", icon: "search" },
    ],
  },
  {
    role: "PATIENT",
    key: "patient-tools",
    title: "Herramientas",
    items: [
      { href: "/patient/reminders", label: "Recordatorios", icon: "reminders" },
      { href: "/patient/imports", label: "Importar estudios", icon: "imports" },
      { href: "/patient/summary", label: "Preparar consulta", icon: "summary" },
      { href: "/patient/compare", label: "Comparar estudios", icon: "compare" },
      { href: "/patient/highlights", label: "Destacados", icon: "highlights" },
      { href: "/patient/share", label: "Accesos compartidos", icon: "share" },
      { href: "/patient/family", label: "Mi familia", icon: "family" },
    ],
  },
  {
    role: "DOCTOR",
    key: "doctor",
    title: "Profesional",
    items: [{ href: "/doctor", label: "Pacientes", icon: "doctor", primary: true }],
  },
  {
    role: "ADMIN",
    key: "admin",
    title: "Administración",
    items: [
      { href: "/admin", label: "Resumen", icon: "overview", exact: true, primary: true },
      { href: "/admin/users", label: "Usuarios", icon: "users", primary: true },
      { href: "/admin/doctors", label: "Médicos", icon: "verify", primary: true },
      { href: "/admin/caregivers", label: "Vínculos", icon: "family" },
      { href: "/admin/organizations", label: "Instituciones", icon: "organizations" },
    ],
  },
  {
    key: "account",
    title: "Cuenta",
    items: [
      { href: "/notifications", label: "Notificaciones", icon: "notifications", badge: "notifications" },
      { href: "/settings/activity", label: "Actividad", icon: "activity" },
      { href: "/settings", label: "Configuración", icon: "settings", exclude: ["/settings/activity", "/settings/notifications"] },
    ],
  },
];
