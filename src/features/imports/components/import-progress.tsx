"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Mientras la importación se procesa, refresca la pantalla cada pocos segundos. */
export function ImportAutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [active, router]);
  return null;
}
