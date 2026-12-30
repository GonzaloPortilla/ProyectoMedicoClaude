import { ChevronDown, Users } from "lucide-react";
import { switchPersonAction } from "@/features/family/actions";
import { cn } from "@/lib/utils";

export type SwitcherPerson = { patientId: string; name: string; own: boolean };

/**
 * "Estás viendo: X ▼" — siempre visible para pacientes. Usa <details> (sin JS) y cada opción
 * es un formulario que cambia la persona activa EN EL SERVIDOR (validado contra los vínculos).
 */
export function PersonSwitcher({ persons, activeId, compact }: { persons: SwitcherPerson[]; activeId: string; compact?: boolean }) {
  const active = persons.find((p) => p.patientId === activeId) ?? persons[0];
  if (!active) return null;
  const dependent = !active.own;
  return (
    <details className={cn("group relative", compact ? "" : "w-full")} data-testid="person-switcher">
      <summary
        className={cn(
          "flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 ring-inset [&::-webkit-details-marker]:hidden",
          dependent ? "bg-violet-50 text-violet-900 ring-violet-200" : "bg-ink/[0.03] text-ink ring-line",
          compact ? "max-w-[58vw]" : "w-full",
        )}
        aria-label={`Estás viendo: ${active.name}. Cambiar de perfil`}
      >
        <Users aria-hidden className="size-4 shrink-0 opacity-70" />
        <span className="min-w-0 flex-1 truncate">
          {compact ? null : <span className="text-ink-soft">Estás viendo: </span>}
          <strong className="font-semibold">{active.name}</strong>
        </span>
        {persons.length > 1 ? <ChevronDown aria-hidden className="size-4 shrink-0 transition group-open:rotate-180" /> : null}
      </summary>
      {persons.length > 1 ? (
        <div className="absolute right-0 left-0 z-30 mt-1 min-w-56 rounded-xl border border-line bg-surface p-1 shadow-lg">
          {persons.map((p) => (
            <form key={p.patientId} action={switchPersonAction}>
              <input type="hidden" name="patientId" value={p.patientId} />
              <button
                type="submit"
                disabled={p.patientId === active.patientId}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-ink/[0.04] disabled:font-semibold disabled:opacity-100"
              >
                <span className="truncate">{p.name}</span>
                <span className="shrink-0 text-xs text-ink-soft">{p.patientId === active.patientId ? "Activo" : p.own ? "Tu perfil" : "A cargo"}</span>
              </button>
            </form>
          ))}
        </div>
      ) : null}
    </details>
  );
}
