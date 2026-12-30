import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardBody } from "@/components/ui/card";
import { ShareForm } from "@/features/sharing/components/share-form";
import { listActiveCategories } from "@/server/medical/records";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Compartir con un profesional" };

export default async function NewSharePage() {
  await requirePatient("share");
  const categories = await listActiveCategories();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-1">
            <Link href="/patient/share" className="hover:text-ink">
              Accesos compartidos
            </Link>
            <ChevronRight className="size-3.5" /> Nuevo
          </span>
        }
        title="Compartir con un profesional"
        description="Para un médico que no usa Vitalia: va a poder ver, sin registrarse, sólo lo que elijas y sólo durante el tiempo que indiques."
      />
      <Card>
        <CardBody className="sm:p-6">
          <ShareForm categories={categories} />
        </CardBody>
      </Card>
    </div>
  );
}
