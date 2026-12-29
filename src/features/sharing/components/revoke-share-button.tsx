"use client";

import { ShieldOff } from "lucide-react";
import { revokeShareLinkAction } from "@/features/sharing/actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function RevokeShareButton({ id }: { id: string }) {
  return (
    <ConfirmDialog
      title="¿Revocar este acceso temporal?"
      description="El enlace, su QR y cualquier documento abierto desde él dejan de funcionar de inmediato."
      confirmLabel="Revocar"
      pendingLabel="Revocando…"
      action={revokeShareLinkAction}
      fields={{ id }}
      trigger={{
        content: (
          <>
            <ShieldOff className="size-3.5" /> Revocar
          </>
        ),
      }}
    />
  );
}
