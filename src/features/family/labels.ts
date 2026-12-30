export const RELATIONSHIP_LABELS = {
  PARENT: "Madre / padre (hijo/a menor)",
  LEGAL_GUARDIAN: "Tutor/a o curador/a",
  CHILD: "Hija / hijo (madre o padre mayor)",
  CAREGIVER: "Persona de cuidado",
  OTHER: "Otro vínculo",
} as const;

export const LINK_STATUS_LABELS = { PENDING: "Pendiente de verificación", VERIFIED: "Verificado: falta aceptar", ACTIVE: "Activo", REVOKED: "Revocado" } as const;
export const LINK_STATUS_TONES = { PENDING: "amber", VERIFIED: "blue", ACTIVE: "brand", REVOKED: "neutral" } as const;

export const EVIDENCE_TYPES = ["Partida de nacimiento", "Sentencia de tutela o curatela", "Autorización firmada por la persona", "Otro documento"] as const;

export const CAP_LABELS = { canView: "Ver", canEdit: "Cargar y editar", canShare: "Compartir con médicos", canManage: "Gestionar responsables y exportar" } as const;

export function capsSummary(l: { canView: boolean; canEdit: boolean; canShare: boolean; canManage: boolean }) {
  return (Object.keys(CAP_LABELS) as (keyof typeof CAP_LABELS)[]).filter((k) => l[k]).map((k) => CAP_LABELS[k]).join(" · ");
}
