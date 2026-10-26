import { describe, expect, it } from "vitest";
import { hashToken } from "@/app/cadastro/verify-token";
import { RESET_TOKEN_TTL_MS, formatoTokenValido, novoTokenRecuperacao, tokenVigente } from "./reset-token";

describe("token de recuperação de senha", () => {
  it("gera token de 43 caracteres, guarda só o hash e vence em 1 hora", () => {
    const agora = new Date("2026-10-26T12:00:00Z");
    const t = novoTokenRecuperacao(agora);
    expect(formatoTokenValido(t.token)).toBe(true);
    expect(t.hash).toBe(hashToken(t.token));
    expect(t.hash).not.toContain(t.token);
    expect(t.expiraEm.getTime() - agora.getTime()).toBe(RESET_TOKEN_TTL_MS);
  });

  it("recusa formato estranho antes de ir ao banco", () => {
    expect(formatoTokenValido("")).toBe(false);
    expect(formatoTokenValido("a".repeat(42))).toBe(false);
    expect(formatoTokenValido("a".repeat(42) + "!")).toBe(false);
  });

  it("token vencido ou sem prazo não vale", () => {
    const agora = new Date("2026-10-26T12:00:00Z");
    expect(tokenVigente(new Date(agora.getTime() + 1000), agora)).toBe(true);
    expect(tokenVigente(agora, agora)).toBe(false);
    expect(tokenVigente(null, agora)).toBe(false);
  });
});
