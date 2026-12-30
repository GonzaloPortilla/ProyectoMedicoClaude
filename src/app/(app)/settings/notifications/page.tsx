import type { Metadata } from "next";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PreferencesForm } from "@/features/notifications/components/preferences-form";
import { requireUser } from "@/server/auth/dal";
import { getPreferences } from "@/server/notifications/notify";

export const metadata: Metadata = { title: "Notificaciones" };

export default async function NotificationSettingsPage() {
  const user = await requireUser();
  const prefs = await getPreferences(user.id);
  return (
    <Card>
      <CardHeader title="Preferencias de notificaciones" description="Elegí cómo y sobre qué querés que te avisemos. Sin publicidad ni mensajes promocionales." />
      <CardBody>
        <PreferencesForm prefs={prefs} isPatient={user.roles.includes("PATIENT")} />
      </CardBody>
    </Card>
  );
}
