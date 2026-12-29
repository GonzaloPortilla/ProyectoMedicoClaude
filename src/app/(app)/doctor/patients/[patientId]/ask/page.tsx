import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { AskPanel } from "@/features/assistant/components/ask-panel";
import { askPatientAction } from "@/features/assistant/actions";
import { PermissionChips } from "@/features/access/components/permission-chips";
import { summarizePermissions } from "@/features/access/format";
import { requireDoctorAccess } from "@/server/doctor/context";
import { listActiveCategories } from "@/server/medical/records";
import { db } from "@/server/db";
import { fullName } from "@/lib/utils";

export const metadata: Metadata = { title: "Consultar historial del paciente" };

const EXAMPLES = ["Mostrame los últimos análisis", "¿Qué medicación tiene registrada?", "Últimos valores de colesterol", "¿Qué estudios cardiológicos tiene?"];

export default async function DoctorAskPage({ params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  // Acceso vigente obligatorio para ver la pantalla; cada pregunta lo vuelve a verificar.
  const { access } = await requireDoctorAccess(patientId);
  const [patient, categories] = await Promise.all([
    db.patientProfile.findUniqueOrThrow({ where: { id: patientId }, select: { user: { select: { firstName: true, lastName: true } } } }),
    listActiveCategories(),
  ]);
  const perms = [...access.permissions].map((p) => {
    const [resourceType, resourceKey, action] = p.split(":") as [string, string, string];
    return { resourceType, resourceKey, action };
  });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow={
          <span className="inline-flex items-center gap-1">
            <Link href={`/doctor/patients/${patientId}`} className="hover:text-ink">
              {fullName(patient.user)}
            </Link>
            <ChevronRight className="size-3.5" /> Consultar historial
          </span>
        }
        title="Consultar historial"
        description="Preguntá en lenguaje natural. Sólo se busca en la información que el paciente te autorizó y mientras tu acceso esté vigente."
      />
      <Card className="mb-5 p-4">
        <p className="mb-2 text-xs font-medium text-muted">Información disponible para tus consultas</p>
        <PermissionChips summary={summarizePermissions(perms as Parameters<typeof summarizePermissions>[0], new Map(categories.map((c) => [c.slug, c.name])))} />
      </Card>
      <AskPanel action={askPatientAction} examples={EXAMPLES} viewer="doctor" patientId={patientId} />
    </div>
  );
}
