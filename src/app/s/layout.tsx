import type { Metadata } from "next";
import { LogoMark } from "@/components/logo";

// Páginas para profesionales invitados: sin navegación de la app y fuera de los buscadores.
export const metadata: Metadata = { title: "Información compartida", robots: { index: false, follow: false } };

export default function SharedLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line bg-surface/80 px-4 py-3 sm:px-6 print:hidden">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
          {/* Sin enlaces: el invitado no navega hacia otras áreas de la aplicación. */}
          <span className="inline-flex items-center gap-2.5">
            <LogoMark />
            <span className="text-[17px] font-semibold tracking-tight text-ink">Vitalia</span>
          </span>
          <span className="text-xs text-muted">Acceso temporal para profesionales</span>
        </div>
      </header>
      <main id="contenido" className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-10">{children}</main>
    </div>
  );
}
