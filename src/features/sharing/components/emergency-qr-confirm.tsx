"use client";

import type { ReactNode } from "react";
import { emergencyQrAction } from "@/features/sharing/actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function EmergencyQrConfirm({ action, title, description, confirmLabel, trigger }: { action: "regenerate" | "disable"; title: string; description: string; confirmLabel: string; trigger: ReactNode }) {
  return <ConfirmDialog title={title} description={description} confirmLabel={confirmLabel} pendingLabel="Procesando…" action={emergencyQrAction} fields={{ action }} trigger={{ content: trigger }} />;
}
