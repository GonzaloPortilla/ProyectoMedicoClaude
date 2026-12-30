import "server-only";
import { unstable_rethrow } from "next/navigation";
import type { FormState } from "@/lib/form";

export const PERSON_CHANGED_ERROR = "Cambiaste de perfil en otra pestaña. Recargá la página para ver a quién corresponde antes de guardar.";
export const UNEXPECTED_ERROR = "No pudimos completar la operación. Revisá tu conexión y probá de nuevo en unos minutos.";

/**
 * Envuelve una server action de formulario: si ocurre un error inesperado (base de datos
 * caída, timeout…) devuelve un mensaje amable en lugar de dejar el formulario sin respuesta.
 * Las redirecciones y notFound() de Next se relanzan normalmente.
 * El error se registra sin datos del formulario.
 */
export function withFormErrors<A extends unknown[], S extends FormState = FormState>(name: string, fn: (...args: A) => Promise<S>) {
  return async (...args: A): Promise<S> => {
    try {
      // Fase 10: si el formulario muestra otra persona que la activa, no se guarda nada.
      const fd = args.find((a): a is FormData => a instanceof FormData);
      if (fd?.has("__person")) {
        const { personMismatch } = await import("@/server/patient/context");
        if (await personMismatch(fd)) return { status: "error", message: PERSON_CHANGED_ERROR } as S;
      }
      return await fn(...args);
    } catch (error) {
      unstable_rethrow(error);
      console.error(`[action:${name}] Error inesperado`, error instanceof Error ? error.message : "error");
      return { status: "error", message: UNEXPECTED_ERROR } as S;
    }
  };
}
