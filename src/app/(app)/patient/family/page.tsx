import type { Metadata } from "next";
import { Plus, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { acceptLinkAction, revokeLinkAction } from "@/features/family/actions";
import { BasicsForm, InviteForm } from "@/features/family/components/family-forms";
import { capsSummary, LINK_STATUS_LABELS, LINK_STATUS_TONES, RELATIONSHIP_LABELS } from "@/features/family/labels";
import { formatDate } from "@/lib/utils";
import { db } from "@/server/db";
import { requirePatient } from "@/server/patient/context";
import { personName } from "@/server/persons/access";
import { listMyLinks, listResponsibles } from "@/server/persons/links";

export const metadata: Metadata = { title: "Mi familia" };

export default async function FamilyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, patientId, person } = await requirePatient();
  const sp = await searchParams;
  const [mine, responsibles, basics] = await Promise.all([
    listMyLinks(user.id),
    listResponsibles(user.id, patientId),
    person.own ? null : db.patientProfile.findUnique({ where: { id: patientId }, select: { firstName: true, lastName: true, dateOfBirth: true, sex: true, userId: true } }),
  ]);
  const activeName = personName(person);
  const canManage = person.caps.has("manage");

  return (
    <>
      <PageHeader
        eyebrow="Cuenta"
        title="Mi familia"
        description="Administrá la información de salud de las personas a tu cargo. Cada vínculo se verifica antes de dar acceso y podés revocarlo en cualquier momento."
        action={
          <ButtonLink href="/patient/family/new">
            <Plus className="size-4" /> Agregar persona a cargo
          </ButtonLink>
        }
      />
      {sp.creado === "1" ? (
        <Alert tone="success" className="mb-5">
          Solicitud registrada. El vínculo queda <strong>pendiente de verificación</strong>: todavía no tenés acceso a ese perfil.
        </Alert>
      ) : null}

      <div className="space-y-5">
        <Card>
          <CardHeader title="Personas que administrás" description="Sólo los vínculos activos aparecen en «Estás viendo»." />
          <CardBody>
            {mine.length === 0 ? (
              <p className="text-sm text-ink-soft">Todavía no administrás a otra persona.</p>
            ) : (
              <ul className="divide-y divide-line">
                {mine.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="my-link">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{personName(l.patient)}</p>
                      <p className="text-sm text-ink-soft">
                        {RELATIONSHIP_LABELS[l.relationship]}
                        {l.patient.dateOfBirth ? ` · nació el ${formatDate(l.patient.dateOfBirth)}` : ""}
                        {l.patient.userId ? " · tiene cuenta propia" : ""}
                      </p>
                      <p className="mt-1 text-xs text-muted">{capsSummary(l)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={LINK_STATUS_TONES[l.status]} dot>
                        {LINK_STATUS_LABELS[l.status]}
                      </Badge>
                      {l.status === "VERIFIED" ? (
                        <form action={acceptLinkAction} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="linkId" value={l.id} />
                          <label className="flex items-center gap-1.5 text-xs text-ink-soft">
                            <input type="checkbox" name="responsibility" required className="size-4 accent-brand-600" /> Acepto la responsabilidad
                          </label>
                          <SubmitButton size="sm" pendingLabel="…">
                            Aceptar
                          </SubmitButton>
                        </form>
                      ) : null}
                      {l.status !== "REVOKED" ? (
                        <ConfirmDialog
                          trigger={{ content: l.status === "ACTIVE" ? "Dejar de administrar" : "Cancelar", variant: "ghost" }}
                          title="¿Terminar este vínculo?"
                          description="Dejás de ver y cargar información de esta persona. Su historia no se borra y el cambio queda registrado."
                          confirmLabel="Terminar vínculo"
                          action={revokeLinkAction}
                          fields={{ linkId: l.id }}
                        />
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        {basics && !basics.userId && person.caps.has("edit") ? (
          <Card>
            <CardHeader title={`Datos de ${activeName}`} description="Identificación básica de la persona a cargo." />
            <CardBody>
              <BasicsForm defaults={{ firstName: basics.firstName, lastName: basics.lastName, dateOfBirth: basics.dateOfBirth ? basics.dateOfBirth.toISOString().slice(0, 10) : "", sex: basics.sex ?? "" }} />
            </CardBody>
          </Card>
        ) : null}

        {responsibles ? (
          <Card>
            <CardHeader title={person.own ? "Quiénes acompañan tu información" : `Responsables de ${activeName}`} description="Cada responsable tiene sus propios permisos. Nadie más que vos (o quien gestione el perfil) puede sumar responsables." />
            <CardBody className="space-y-5">
              {responsibles.length === 0 ? (
                <p className="text-sm text-ink-soft">No hay otras cuentas vinculadas.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {responsibles.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="responsible">
                      <div>
                        <p className="font-medium text-ink">
                          {r.account.firstName} {r.account.lastName}
                          {r.account.id === user.id ? " (vos)" : ""}
                        </p>
                        <p className="text-sm text-ink-soft">
                          {RELATIONSHIP_LABELS[r.relationship]} · {capsSummary(r)}
                        </p>
                        {r.verificationMethod ? <p className="text-xs text-muted">Verificado {r.verificationMethod === "ADMIN_REVIEW" ? "por revisión de documentación" : "con consentimiento del titular"}{r.verifiedAt ? ` el ${formatDate(r.verifiedAt)}` : ""}</p> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={LINK_STATUS_TONES[r.status]} dot>
                          {LINK_STATUS_LABELS[r.status]}
                        </Badge>
                        {r.status !== "REVOKED" && r.account.id !== user.id && (person.own || r.status !== "ACTIVE") ? (
                          <ConfirmDialog
                            trigger={{ content: "Revocar", variant: "ghost" }}
                            title="¿Revocar este vínculo?"
                            description="Esa cuenta pierde el acceso de inmediato. La información no se borra y la revocación queda en la actividad."
                            confirmLabel="Revocar"
                            action={revokeLinkAction}
                            fields={{ linkId: r.id }}
                          />
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {canManage ? <InviteForm own={person.own} personName={activeName} /> : null}
            </CardBody>
          </Card>
        ) : null}

        <Card>
          <CardBody className="flex gap-3 text-sm text-ink-soft">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
            <div className="space-y-2">
              <p>
                <strong className="text-ink">Cómo funciona.</strong> Declarar un vínculo no da acceso. Primero se verifica (con la documentación que indicaste, o con el consentimiento de la propia persona si tiene cuenta) y después lo aceptás. Recién ahí aparece en «Estás viendo».
              </p>
              <p>
                <strong className="text-ink">Mayoría de edad.</strong> Vitalia no transfiere el control automáticamente al cumplir 18 años. Cuando la persona crea su cuenta, se le transfiere la titularidad de su historia completa y decide qué responsables conservan acceso.
              </p>
            </div>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
