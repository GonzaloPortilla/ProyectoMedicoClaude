import { sectionLabel } from "@/features/access/resources";

const timeFmt = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Argentina/Buenos_Aires" });
const dateFmt = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });

/** "17:35" si es hoy; "16/11/2026 17:35" si no. */
export function shortDateTime(d: Date, now = new Date()) {
  return dateFmt.format(d) === dateFmt.format(now) ? timeFmt.format(d) : `${dateFmt.format(d)} ${timeFmt.format(d)}`;
}

export function sharedLabels(resources: { resourceType: string; resourceKey: string }[], categoryNames: Map<string, string>) {
  return resources.map((r) => (r.resourceType === "HEALTH_SECTION" ? sectionLabel(r.resourceKey) : (categoryNames.get(r.resourceKey) ?? r.resourceKey)));
}
