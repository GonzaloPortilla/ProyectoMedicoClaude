import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { AskPanel } from "@/features/assistant/components/ask-panel";
import { askHistoryAction } from "@/features/assistant/actions";
import { requirePatient } from "@/server/patient/context";

export const metadata: Metadata = { title: "Preguntale a tu historial" };

const EXAMPLES = [
  "¿Cuándo fue mi último análisis de sangre?",
  "¿Qué estudios cardiológicos tengo?",
  "¿Cuáles fueron mis últimos valores de glucemia?",
  "¿Cuándo empecé a tomar atorvastatina?",
  "¿Qué estudios me hice durante 2026?",
];

export default async function AskPage() {
  await requirePatient();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Preguntale a tu historial" description="Escribí tu pregunta con tus palabras. Buscamos en tus estudios, resultados, medicación y antecedentes, y te mostramos de dónde sale cada dato." />
      <AskPanel action={askHistoryAction} examples={EXAMPLES} viewer="patient" />
    </div>
  );
}
