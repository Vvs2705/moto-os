import { beforeEach, describe, expect, it, vi } from "vitest";

const queryRaw = vi.fn();
vi.mock("@/lib/db", () => ({ db: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }));

const { hitRateLimit } = await import("@/lib/rate-limit-db");

// chaves de propósito: `mockReset()` devolve o próprio mock e o vitest trataria a função devolvida
// pelo beforeEach como cleanup — chamando `queryRaw()` (rejeitado) depois do teste e falhando o teste.
beforeEach(() => { queryRaw.mockReset(); });

describe("hitRateLimit", () => {
  it("permite enquanto o contador do banco não passa do limite", async () => {
    queryRaw.mockResolvedValue([{ count: 20 }]);
    expect(await hitRateLimit("portal:cpf:abc", 20, 3600)).toBe(true);
  });

  it("bloqueia quando o contador do banco passa do limite", async () => {
    queryRaw.mockResolvedValue([{ count: 21 }]);
    expect(await hitRateLimit("portal:cpf:abc", 20, 3600)).toBe(false);
  });

  it("manda chave e janela como parâmetros, nunca interpolados no SQL", async () => {
    queryRaw.mockResolvedValue([{ count: 1 }]);
    await hitRateLimit("portal:ip:1.2.3.4", 30, 3600);
    const [strings, ...values] = queryRaw.mock.calls[0];
    expect(strings.join("?")).toContain('INSERT INTO "RateLimit"');
    expect(strings.join("?")).toContain("ON CONFLICT (key) DO UPDATE");
    expect(values).toContain("portal:ip:1.2.3.4");
    expect(values).toContain(3600);
  });

  it("falha aberto: banco fora não derruba a rota", async () => {
    queryRaw.mockRejectedValue(new Error("connection refused"));
    expect(await hitRateLimit("k", 1, 60)).toBe(true);
  });
});
