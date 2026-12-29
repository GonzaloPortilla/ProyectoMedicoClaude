/**
 * Política del proveedor del asistente.
 *
 * - "local" (predeterminado): todo se resuelve en el servidor, sin servicios externos.
 * - "anthropic": EXPERIMENTAL. Envía a Anthropic los datos de salud recuperados para cada
 *   pregunta. En producción queda BLOQUEADO hasta que se complete la revisión legal y de
 *   privacidad y se declare explícitamente con ASSISTANT_EXTERNAL_APPROVED="true".
 *   Fuera de producción se permite sólo para pruebas con datos ficticios.
 */
export type AssistantProvider = "local" | "anthropic";

export class AssistantProviderBlockedError extends Error {
  constructor() {
    super(
      'ASSISTANT_PROVIDER="anthropic" está bloqueado en producción: envía datos de salud a un servicio externo. ' +
        'Completá la revisión legal y de privacidad y declarala con ASSISTANT_EXTERNAL_APPROVED="true", o usá el proveedor local.',
    );
    this.name = "AssistantProviderBlockedError";
  }
}

export function resolveAssistantProvider(env: Record<string, string | undefined>): AssistantProvider {
  const requested = (env.ASSISTANT_PROVIDER ?? "local").trim().toLowerCase();
  if (requested !== "anthropic") return "local";
  if (env.NODE_ENV === "production" && env.ASSISTANT_EXTERNAL_APPROVED !== "true") throw new AssistantProviderBlockedError();
  return "anthropic";
}
