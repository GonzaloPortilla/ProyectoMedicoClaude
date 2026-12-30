"use server";

import { revalidatePath } from "next/cache";
import { authorizePatient } from "@/server/patient/context";
import { authorizeVerifiedDoctor } from "@/server/doctor/context";
import { getDoctorAccess } from "@/server/access/policy";
import { requestContext } from "@/server/audit/request";
import { audit } from "@/server/audit/log";
import { limiters } from "@/server/auth/rate-limit";
import { askAssistant, MAX_QUESTION, type AssistantAnswer } from "@/server/assistant/assistant";
import { setFavorite, FAVORITE_TARGETS } from "@/server/assistant/favorites";
import { db } from "@/server/db";
import type { FavoriteTarget } from "@/generated/prisma/enums";

export type AskState = { question?: string; answer?: AssistantAnswer; error?: string; at?: number };

function readQuestion(formData: FormData): string | { error: string } {
  const q = formData.get("question");
  const question = typeof q === "string" ? q.trim() : "";
  if (question.length < 3) return { error: "Escribí una pregunta un poco más larga." };
  if (question.length > MAX_QUESTION) return { error: `La pregunta admite hasta ${MAX_QUESTION} caracteres.` };
  return question;
}

const UNEXPECTED = "No pudimos responder en este momento. Probá de nuevo en unos segundos.";

/** "Preguntale a tu historial" — el paciente pregunta sobre SUS datos. */
export async function askHistoryAction(_prev: AskState, formData: FormData): Promise<AskState> {
  const ctx = await authorizePatient("view", formData);
  if (!ctx) return { error: "Tu sesión venció. Volvé a ingresar." };
  const question = readQuestion(formData);
  if (typeof question !== "string") return question;
  if (!limiters.assistant.consume(`ask:${ctx.user.id}`).allowed) return { question, error: "Hiciste muchas preguntas seguidas. Esperá unos minutos." };
  try {
    const answer = await askAssistant({ viewer: "patient", patientId: ctx.patientId }, question, { actorUserId: ctx.user.id, ctx: await requestContext() });
    return { question, answer, at: Date.now() };
  } catch (error) {
    console.error("[assistant] Error", error instanceof Error ? error.name : "error");
    return { question, error: UNEXPECTED };
  }
}

/**
 * Un médico pregunta sobre un paciente. El acceso se vuelve a evaluar en CADA pregunta: si fue
 * revocado o venció, no se responde nada (y el intento queda registrado).
 */
export async function askPatientAction(_prev: AskState, formData: FormData): Promise<AskState> {
  const user = await authorizeVerifiedDoctor();
  if (!user) return { error: "No tenés permiso para realizar esta acción." };
  const patientId = formData.get("patientId");
  if (typeof patientId !== "string" || patientId.length > 64) return { error: "Paciente inválido." };
  const question = readQuestion(formData);
  if (typeof question !== "string") return question;
  const access = await getDoctorAccess(user.id, patientId);
  if (!access) {
    const exists = await db.patientProfile.findUnique({ where: { id: patientId }, select: { id: true } });
    if (exists) await audit({ action: "ACCESS_DENIED", outcome: "DENIED", actorType: "DOCTOR", actorUserId: user.id, subjectPatientId: patientId, resourceType: "PATIENT", resourceId: patientId, metadata: { kind: "assistant" } }, await requestContext());
    return { question, error: "No tenés un acceso vigente a este paciente." };
  }
  if (!limiters.assistant.consume(`ask:${user.id}`).allowed) return { question, error: "Hiciste muchas preguntas seguidas. Esperá unos minutos." };
  try {
    const answer = await askAssistant({ viewer: "doctor", patientId, access }, question, { actorUserId: user.id, ctx: await requestContext() });
    return { question, answer, at: Date.now() };
  } catch (error) {
    console.error("[assistant] Error", error instanceof Error ? error.name : "error");
    return { question, error: UNEXPECTED };
  }
}

/** Marcar / desmarcar como importante. */
export async function toggleFavoriteAction(formData: FormData): Promise<void> {
  const ctx = await authorizePatient("edit", formData);
  if (!ctx) return;
  const type = formData.get("type");
  const id = formData.get("id");
  const on = formData.get("on") === "1";
  if (typeof id !== "string" || !FAVORITE_TARGETS.includes(type as (typeof FAVORITE_TARGETS)[number])) return;
  const result = await setFavorite(ctx.patientId, type as FavoriteTarget, id, on);
  if (result === null) return;
  await audit(
    { action: "FAVORITE_CHANGED", actorType: "PATIENT", actorUserId: ctx.user.id, subjectPatientId: ctx.patientId, resourceType: type === "RECORD" ? "MEDICAL_RECORD" : (type as string), resourceId: id, metadata: { status: on ? "on" : "off" } },
    await requestContext(),
  );
  revalidatePath("/patient", "layout");
}
