import { describe, expect, it } from "vitest";
import { RESEND_INTERVAL_MS, VERIFY_TOKEN_TTL_MS, hashToken, novoTokenVerificacao, reenvioRecente } from "./verify-token";

describe("token de confirmação de e-mail", () => {
  it("gera token base64url de 32 bytes, hash sha256 e validade de 48 h", () => {
    const now = new Date("2026-09-04T12:00:00Z");
    const v = novoTokenVerificacao(now);
    expect(v.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(v.hash).toBe(hashToken(v.token));
    expect(v.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(v.hash).not.toContain(v.token);
    expect(v.expiraEm.getTime() - now.getTime()).toBe(VERIFY_TOKEN_TTL_MS);
    expect(novoTokenVerificacao(now).token).not.toBe(v.token);
  });

  it("reenvio: bloqueia dentro de 10 min do último token e libera depois", () => {
    const now = new Date("2026-09-04T12:00:00Z");
    const recente = novoTokenVerificacao(new Date(now.getTime() - 5 * 60_000)).expiraEm;
    const antigo = novoTokenVerificacao(new Date(now.getTime() - RESEND_INTERVAL_MS - 1000)).expiraEm;
    expect(reenvioRecente(recente, now)).toBe(true);
    expect(reenvioRecente(antigo, now)).toBe(false);
    expect(reenvioRecente(null, now)).toBe(false);
  });
});
