import { Star } from "lucide-react";
import type { FavoriteTarget } from "@/generated/prisma/enums";
import { toggleFavoriteAction } from "@/features/assistant/actions";
import { cn } from "@/lib/utils";

/** Marca o desmarca como importante. Funciona sin JavaScript (formulario con server action). */
export function FavoriteButton({ type, id, on, label, compact = false }: { type: FavoriteTarget; id: string; on: boolean; label: string; compact?: boolean }) {
  return (
    <form action={toggleFavoriteAction} className="relative z-10 inline-flex">
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="on" value={on ? "0" : "1"} />
      <button
        type="submit"
        aria-pressed={on}
        aria-label={on ? `Quitar «${label}» de destacados` : `Marcar «${label}» como importante`}
        title={on ? "Quitar de destacados" : "Marcar como importante"}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-lg text-[13px] font-medium transition-colors",
          compact ? "size-8 justify-center" : "h-8 px-2.5 ring-1 ring-inset",
          on ? "text-amber-600 ring-amber-200 hover:bg-amber-50" : "text-muted ring-line hover:bg-ink/[0.04] hover:text-ink",
        )}
      >
        <Star className={cn("size-4", on && "fill-amber-400 text-amber-500")} aria-hidden />
        {compact ? null : on ? "Destacado" : "Destacar"}
      </button>
    </form>
  );
}
