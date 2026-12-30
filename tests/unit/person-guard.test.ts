import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Controles estáticos de la Fase 10: ninguna server action de paciente puede quedar sin
 * declarar el permiso que necesita sobre la persona activa, y las que reciben formularios
 * pasan el FormData para la protección contra cargas en el perfil equivocado.
 */
const ACTION_FILES = ["access", "assistant", "calendar", "documents", "health", "imports", "medications", "metrics", "records", "reminders", "sharing"].map((f) => `src/features/${f}/actions.ts`);

describe("autorización por persona activa", () => {
  it("toda llamada a authorizePatient declara su capacidad", () => {
    for (const f of ACTION_FILES) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/authorizePatient\(\)/);
    }
  });
  it("las acciones de compartir exigen el permiso de compartir", () => {
    for (const f of ["src/features/access/actions.ts", "src/features/sharing/actions.ts"]) {
      const calls = readFileSync(f, "utf8").match(/authorizePatient\("(\w+)"/g) ?? [];
      expect(calls.length, f).toBeGreaterThan(0);
      for (const c of calls) expect(c, f).toContain('"share"');
    }
  });
  it("exportar exige gestionar y el guard se monta en el layout", () => {
    expect(readFileSync("src/app/api/export/route.ts", "utf8")).toContain('authorizePatient("manage", form)');
    expect(readFileSync("src/app/(app)/layout.tsx", "utf8")).toContain("<PersonFormGuard");
    expect(readFileSync("src/server/action-errors.ts", "utf8")).toContain("personMismatch");
  });
  it("el médico, los enlaces y el QR nunca leen vínculos familiares", () => {
    for (const f of ["src/server/access/doctor-view.ts", "src/server/sharing/guest.ts", "src/server/sharing/emergency.ts", "src/server/assistant/corpus.ts"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/caregiverLink/);
    }
  });
});
