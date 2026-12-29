import type { Metadata } from "next";
import Link from "next/link";
import { Star } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { CategoryIcon } from "@/features/records/components/category-icon";
import { FavoriteButton } from "@/features/assistant/components/favorite-button";
import { listHighlights } from "@/server/assistant/favorites";
import { requirePatient } from "@/server/patient/context";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Información destacada" };

export default async function HighlightsPage() {
  const { patientId } = await requirePatient();
  const items = await listHighlights(patientId);
  return (
    <>
      <PageHeader title="Información destacada" description="Los estudios, informes, documentos y eventos que marcaste como importantes, a mano para cuando los necesites." />
      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Star}
            title="Todavía no destacaste nada"
            description="Tocá la estrella en un estudio, un informe o un evento del historial para tenerlo acá."
            action={
              <ButtonLink href="/patient/history" variant="secondary" size="sm">
                Ir al historial
              </ButtonLink>
            }
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={i.key} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <CategoryIcon slug={i.categorySlug} />
                <Link href={i.href} className="min-w-0 flex-1 hover:underline">
                  <p className="font-medium break-words text-ink">{i.title}</p>
                  <p className="text-[13px] text-muted">{[i.subtitle, i.date ? formatDate(i.date) : null].filter(Boolean).join(" · ")}</p>
                </Link>
                <FavoriteButton type={i.type} id={i.targetId} on label={i.title} compact />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
