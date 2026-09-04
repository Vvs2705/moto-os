import { createHash, randomBytes } from "node:crypto";

/** Token de confirmação de e-mail: 256 bits aleatórios em base64url; o banco guarda SÓ o sha256. */
export const VERIFY_TOKEN_TTL_MS = 48 * 60 * 60_000;
/** Reenvio: no máximo 1 a cada 10 min (medido pelo expiresAt do token vigente, sem coluna nova). */
export const RESEND_INTERVAL_MS = 10 * 60_000;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function novoTokenVerificacao(now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token), expiraEm: new Date(now.getTime() + VERIFY_TOKEN_TTL_MS) };
}

/** true se o token vigente foi gerado há menos de RESEND_INTERVAL_MS (então ainda não pode reenviar). */
export function reenvioRecente(expiresAt: Date | null | undefined, now = new Date()) {
  if (!expiresAt) return false;
  return expiresAt.getTime() - now.getTime() > VERIFY_TOKEN_TTL_MS - RESEND_INTERVAL_MS;
}
