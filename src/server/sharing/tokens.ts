import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";

/**
 * Tokens de enlaces compartidos y del QR de emergencia: 32 bytes aleatorios (256 bits) en
 * base64url. En la base sólo se guarda su SHA-256 para buscarlo; nunca un id predecible.
 */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const isTokenShape = (token: unknown): token is string => typeof token === "string" && TOKEN_RE.test(token);

/** PIN numérico de 6 dígitos generado con un generador criptográfico. */
export function newPin(): string {
  let pin = "";
  do pin = String(randomInt(0, 1_000_000)).padStart(6, "0");
  while (isWeakPin(pin));
  return pin;
}

/** PIN trivial: todos iguales o secuencias ascendentes/descendentes ("000000", "123456", "987654"). */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const digits = [...pin].map(Number);
  const asc = digits.every((d, i) => i === 0 || d === (digits[i - 1]! + 1) % 10);
  const desc = digits.every((d, i) => i === 0 || d === (digits[i - 1]! + 9) % 10);
  return asc || desc;
}
