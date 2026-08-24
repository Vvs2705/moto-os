import { describe, expect, it } from "vitest";
import { loadSessionSecret } from "./session-secret";

/**
 * A guarda antiga media TAMANHO. O placeholder versionado no .env.example tem 55 caracteres e passava:
 * um `cp .env.example .env` em produção publicava a chave que assina toda sessão do sistema.
 */
describe("SESSION_SECRET", () => {
  it("recusa o placeholder do .env.example mesmo tendo mais de 32 caracteres", () => {
    const placeholder = "troque-por-uma-chave-aleatoria-com-32-ou-mais-caracteres";
    expect(placeholder.length).toBeGreaterThan(32);
    expect(() => loadSessionSecret(placeholder, "production")).toThrow(/público do repositório/);
    expect(() => loadSessionSecret(placeholder, "development")).toThrow(/público do repositório/);
  });

  it("recusa o antigo segredo de desenvolvimento quando vem do ambiente", () => {
    expect(() => loadSessionSecret("dev-only-secret-change-me-please-32chars", "production")).toThrow();
  });

  it("exige 32 caracteres em produção e aceita um segredo próprio", () => {
    expect(() => loadSessionSecret(undefined, "production")).toThrow(/ausente/);
    expect(() => loadSessionSecret("curto", "production")).toThrow(/32 caracteres/);
    const real = "K9wJ2q7Zx4Lm8Rt1Bv6Ny3Hs5Pd0Fg2Uc7Ae4Ik9Ol";
    expect(loadSessionSecret(real, "production")).toBe(real);
  });
});
