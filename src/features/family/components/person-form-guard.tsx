"use client";

import { useEffect } from "react";

/**
 * Protección contra cargas en el perfil equivocado (Fase 10).
 *
 * Antes de enviar CUALQUIER formulario de la app, agrega un campo oculto `__person` con la
 * persona que esta pestaña está mostrando. El servidor rechaza la operación si la persona
 * activa de la sesión cambió (por ejemplo, en otra pestaña). Es una defensa adicional: la
 * autorización real siempre se resuelve en el servidor.
 */
export function PersonFormGuard({ patientId }: { patientId: string }) {
  useEffect(() => {
    const stamp = (form: HTMLFormElement) => {
      let input = form.querySelector<HTMLInputElement>('input[name="__person"]');
      if (!input) {
        input = document.createElement("input");
        input.type = "hidden";
        input.name = "__person";
        form.appendChild(input);
      }
      input.defaultValue = patientId; // sobrevive al reset automático del formulario
      input.value = patientId;
    };
    // Se marca al cargar (los formularios de server actions arman el FormData desde el DOM)
    // y otra vez justo antes de enviar.
    document.querySelectorAll("form").forEach(stamp);
    const onSubmit = (e: Event) => {
      if (e.target instanceof HTMLFormElement) stamp(e.target);
    };
    const observer = new MutationObserver(() => document.querySelectorAll("form").forEach(stamp));
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("submit", onSubmit, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [patientId]);
  return null;
}
