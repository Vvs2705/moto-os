import { describe, expect, it } from "vitest";
import { hasPermission } from "@/packages/domain/src";
import { applySyncEvent, supportedSyncEventTypes, syncEventPermission, type Tx } from "./apply-event";

/**
 * Achados de 2026-08-24 que o servidor de sync não segurava. Cada teste aqui falha sem o conserto:
 * autoria forjada pelo payload, saldo de estoque negativo, dois caixas abertos e push sem RBAC.
 *
 * ponytail: o "tx" é um Proxy que grava chamada e devolve uma resposta combinada — nada de Postgres,
 * nada de fixture. Se um dia os handlers dependerem do resultado real do Prisma, aí sim vale um banco.
 */
type Call = { model: string; op: string; args: Record<string, unknown> };

function fakeTx(responses: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const tx = new Proxy({} as Record<string, unknown>, {
    get: (_t, model: string) => {
      // $executeRaw/$queryRaw (ex.: SELECT ... FOR UPDATE) são no-op no fake — não são operações de modelo
      if (model === "$executeRaw" || model === "$queryRaw") return async () => 0;
      return (
      new Proxy({} as Record<string, unknown>, {
        get: (_m, op: string) => async (args: Record<string, unknown>) => {
          calls.push({ model, op, args });
          return responses[`${model}.${op}`] ?? null;
        },
      }));
    },
  }) as unknown as Tx;
  return { tx, calls, find: (model: string, op: string) => calls.find((c) => c.model === model && c.op === op) };
}

const ctx = { organizationId: "org-1", deviceId: "dev-1", userId: "mecanico-real" };
const event = (eventType: string, payload: unknown) => ({
  id: "11111111-1111-4111-8111-111111111111",
  eventType,
  entityType: "X",
  entityId: "22222222-2222-4222-8222-222222222222",
  operation: "EVENT",
  payload,
  createdAt: "2026-08-24T12:00:00.000Z",
});

describe("autoria do evento", () => {
  it("grava o usuário do token, ignorando o userId enviado no payload", async () => {
    const { tx, find } = fakeTx({
      "financialAccount.findFirst": { id: "acc-1", status: "OPEN" },
    });

    await applySyncEvent(
      tx,
      event("PaymentReceived", {
        id: "33333333-3333-4333-8333-333333333333",
        accountId: "acc-1",
        amountCents: 50_000,
        method: "DINHEIRO",
        receivedAt: "2026-08-24T12:00:00.000Z",
        userId: "dono-da-oficina", // dispositivo antigo continua mandando; o servidor descarta
      }),
      ctx,
    );

    expect((find("payment", "create")?.args.data as { userId: string }).userId).toBe("mecanico-real");
    expect((find("auditLog", "create")?.args.data as { userId: string }).userId).toBe("mecanico-real");
  });
});

describe("invariantes de dados no servidor", () => {
  const movement = {
    id: "44444444-4444-4444-8444-444444444444",
    productId: "prod-1",
    type: "WORK_ORDER_CONSUMPTION",
    workOrderId: "wo-1",
    quantityThousandths: -1_000,
    unitCostCents: 2_850,
  };

  it("recusa movimento de estoque que deixa o saldo negativo", async () => {
    const { tx } = fakeTx({
      "product.findFirst": { id: "prod-1" },
      "workOrder.findFirst": { id: "wo-1", quoteId: null },
      "stockMovement.aggregate": { _sum: { quantity: -1 } }, // dois dispositivos baixaram a última peça
    });

    await expect(applySyncEvent(tx, event("StockMovementCreated", movement), ctx)).rejects.toThrow(/[Ee]stoque insuficiente/);
  });

  it("aceita o mesmo movimento quando o saldo continua positivo", async () => {
    const { tx, find } = fakeTx({
      "product.findFirst": { id: "prod-1" },
      "workOrder.findFirst": { id: "wo-1", quoteId: null },
      "stockMovement.aggregate": { _sum: { quantity: 3 } },
    });

    await applySyncEvent(tx, event("StockMovementCreated", movement), ctx);
    expect(find("stockMovement", "create")).toBeDefined();
  });

  it("recusa abrir um segundo caixa com um já aberto na organização", async () => {
    const { tx } = fakeTx({ "cashSession.findFirst": { id: "caixa-de-manha", closedAt: null } });

    const payload = { id: "55555555-5555-4555-8555-555555555555", openingAmountCents: 20_000, openedAt: "2026-08-24T08:00:00.000Z" };
    await expect(applySyncEvent(tx, event("CashOpened", payload), ctx)).rejects.toThrow(/caixa aberto/i);
  });
});

describe("RBAC do push", () => {
  it("todo evento com handler tem permissão mapeada", () => {
    const orphans = supportedSyncEventTypes.filter((e) => !syncEventPermission({ eventType: e, payload: {} })).sort();
    expect(orphans).toEqual([]);
  });

  it("mecânico consome peça na OS mas não recebe dinheiro nem mexe em preço", () => {
    const allowed = (eventType: string, payload: unknown = {}) =>
      hasPermission("MECHANIC", syncEventPermission({ eventType, payload })!);

    expect(allowed("StockMovementCreated", { type: "WORK_ORDER_CONSUMPTION" })).toBe(true);
    expect(allowed("PaymentReceived")).toBe(false);
    expect(allowed("ProductUpdated")).toBe(false);
    expect(allowed("CashClosed")).toBe(false);
    expect(allowed("StockMovementCreated", { type: "ADJUSTMENT" })).toBe(false);
  });
});
