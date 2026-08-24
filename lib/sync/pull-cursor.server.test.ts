import { describe, expect, it, vi } from "vitest";

/**
 * BLOQUEADOR: `sequence` é alocado no INSERT e só fica visível no commit, e o push usa uma transação
 * por evento. Sem marca d'água, um pull que caia entre o commit do evento 11 e o do evento 10 entrega
 * só o 11, o cliente grava cursor=11, e o 10 some para sempre — sem registro em sync_conflicts.
 *
 * O teste prova que NENHUMA das duas consultas (as linhas e o topo do cursor) enxerga o que ainda
 * está quente: se o filtro sumir de qualquer uma delas, o evento em voo volta a ser pulado.
 */
const findMany = vi.fn().mockResolvedValue([]);
vi.mock("@/lib/db", () => ({ db: { syncEvent: { findMany: (...a: unknown[]) => findMany(...a) } } }));
vi.mock("@/lib/api-auth", () => ({
  authenticateDevice: async () => ({ organizationId: "org-1", deviceId: "dev-1", userId: "u-1", role: "OWNER", name: "x" }),
  jsonError: (e: unknown) => Response.json({ error: String(e) }, { status: 400 }),
}));

const { GET } = await import("@/app/api/v1/sync/pull/route");

describe("cursor do pull", () => {
  it("não entrega nem contabiliza evento recém-commitado (marca d'água)", async () => {
    const before = Date.now();
    await GET(new Request("http://localhost/api/v1/sync/pull?cursor=0"));

    expect(findMany).toHaveBeenCalledTimes(2);
    for (const [args] of findMany.mock.calls) {
      const limit = (args.where as { receivedAt?: { lt?: Date } }).receivedAt?.lt;
      expect(limit, "as duas consultas precisam do recorte de visibilidade").toBeInstanceOf(Date);
      expect(limit!.getTime()).toBeLessThanOrEqual(before - 1_000);
    }
  });
});
