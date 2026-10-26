import { randomBytes } from "node:crypto";
import { hashToken } from "@/app/cadastro/verify-token";

/** Link de redefinição de senha: 1 hora, uso único. O banco guarda só o sha256 do token. */
export const RESET_TOKEN_TTL_MS = 60 * 60_000;

export function novoTokenRecuperacao(now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token), expiraEm: new Date(now.getTime() + RESET_TOKEN_TTL_MS) };
}

/** base64url de 32 bytes = 43 caracteres; fora disso nem consulta o banco. */
export const formatoTokenValido = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);

export const tokenVigente = (expiraEm: Date | null | undefined, now = new Date()) => !!expiraEm && expiraEm.getTime() > now.getTime();
