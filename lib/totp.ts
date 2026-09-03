// TOTP (RFC 6238) e códigos de recuperação, só com node:crypto — sem dependência nova.
// HMAC-SHA1, passo de 30 s, 6 dígitos, janela ±1 passo. Segredo de 20 bytes em base32 (RFC 4648).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_PERIOD = 30;
export const TOTP_DIGITS = 6;
export const ISSUER = "Moto-OS";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = ((value << 8) | byte) & 0x1fff; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    value = ((value << 5) | B32.indexOf(ch)) & 0x1fff; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}

export function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const d = createHmac("sha1", secret).update(msg).digest();
  const o = d[19] & 0xf;
  const bin = ((d[o] & 0x7f) << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3];
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

export const totpStep = (nowMs = Date.now()) => Math.floor(nowMs / 1000 / TOTP_PERIOD);

/** Segredo novo (20 bytes, base32) para o app autenticador. */
export const generateSecret = () => base32Encode(randomBytes(20));

export const otpauthUri = (email: string, secret: string) =>
  `otpauth://totp/${ISSUER}:${encodeURIComponent(email)}?secret=${secret}&issuer=${ISSUER}&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD}`;

/**
 * Devolve o passo (contador) que casou com o código, ou null. Janela ±1 passo (relógio do celular).
 * Comparação em tempo constante e sem retorno antecipado: o tempo não revela qual candidato bateu.
 * O chamador guarda o passo aceito e recusa passo <= último usado (anti-replay dentro da janela).
 */
export function verifyTotp(secretB32: string, code: string, nowMs = Date.now()): number | null {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const secret = base32Decode(secretB32), step = totpStep(nowMs), given = Buffer.from(clean);
  let matched: number | null = null;
  for (const delta of [-1, 0, 1]) {
    if (timingSafeEqual(Buffer.from(hotp(secret, step + delta)), given)) matched = step + delta;
  }
  return matched;
}

// Códigos de recuperação: 8 códigos de 10 caracteres (alfabeto sem I/O/0/1), uso único, só o hash no banco.
const RC_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 símbolos → byte & 31 sem viés
export const RECOVERY_CODE_COUNT = 8;

export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = Array.from(randomBytes(10), (b) => RC_ALPHABET[b & 31]).join("");
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

const normalizeRecovery = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Formato salvo: "<salt hex>:<sha256 hex>". Código tem ~50 bits de entropia aleatória; sha256+salt basta. */
export function hashRecoveryCode(code: string): string {
  const salt = randomBytes(8).toString("hex");
  return `${salt}:${createHash("sha256").update(salt + normalizeRecovery(code)).digest("hex")}`;
}

/** Índice do hash que casa com o código informado, ou -1. */
export function matchRecoveryCode(code: string, hashes: string[]): number {
  const clean = normalizeRecovery(code);
  let found = -1;
  hashes.forEach((stored, i) => {
    const [salt, hash] = stored.split(":");
    if (!salt || !hash) return;
    const calc = createHash("sha256").update(salt + clean).digest("hex");
    if (calc.length === hash.length && timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) found = i;
  });
  return found;
}
