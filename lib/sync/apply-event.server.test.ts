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
      "workOrder.findFirst": { id: "wo-1", quoteId: null, status: "IN_PROGRESS" },
      "stockMovement.aggregate": { _sum: { quantity: -1 } }, // dois dispositivos baixaram a última peça
    });

    await expect(applySyncEvent(tx, event("StockMovementCreated", movement), ctx)).rejects.toThrow(/[Ee]stoque insuficiente/);
  });

  it("aceita o mesmo movimento quando o saldo continua positivo", async () => {
    const { tx, find } = fakeTx({
      "product.findFirst": { id: "prod-1" },
      "workOrder.findFirst": { id: "wo-1", quoteId: null, status: "IN_PROGRESS" },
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

/**
 * Achados de 2026-09-03 no servidor de sync. Cada teste falha sem o conserto:
 * orçamento alheio na OS, consumo sem OS / fora de execução, totais ditados pelo cliente,
 * MIME livre no FileQueued, versão e autoria vindas do payload, auditoria na hora do dispositivo.
 */
const uuid = (n: string) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`;

describe("posse e estado das referências", () => {
  it("WorkOrderCreated recusa quoteId de outra oficina", async () => {
    const { tx } = fakeTx({ "vehicle.findFirst": { id: "v-1" } }); // quote.findFirst → null
    const payload = { id: uuid("a"), customerId: "c-1", vehicleId: "v-1", entryKm: 10, number: "OS-1", status: "OPEN", historyId: uuid("b"), quoteId: "orcamento-da-outra-oficina" };
    await expect(applySyncEvent(tx, event("WorkOrderCreated", payload), ctx)).rejects.toThrow(/Orçamento inválido/);
  });

  const consumo = { id: uuid("c"), productId: "prod-1", type: "WORK_ORDER_CONSUMPTION", quantityThousandths: -1_000, unitCostCents: 100 };

  it("WORK_ORDER_CONSUMPTION exige OS e quantidade negativa", async () => {
    const { tx } = fakeTx({ "product.findFirst": { id: "prod-1" }, "workOrder.findFirst": { id: "wo-1", status: "IN_PROGRESS" } });
    await expect(applySyncEvent(tx, event("StockMovementCreated", consumo), ctx)).rejects.toThrow(/workOrderId/);
    await expect(applySyncEvent(tx, event("StockMovementCreated", { ...consumo, workOrderId: "wo-1", quantityThousandths: 1_000 }), ctx)).rejects.toThrow(/workOrderId/);
  });

  it("WORK_ORDER_CONSUMPTION só em OS em execução", async () => {
    const aberta = fakeTx({ "product.findFirst": { id: "prod-1" }, "workOrder.findFirst": { id: "wo-1", status: "OPEN" }, "stockMovement.aggregate": { _sum: { quantity: 3 } } });
    await expect(applySyncEvent(aberta.tx, event("StockMovementCreated", { ...consumo, workOrderId: "wo-1" }), ctx)).rejects.toThrow(/não está em execução/);

    const emExecucao = fakeTx({ "product.findFirst": { id: "prod-1" }, "workOrder.findFirst": { id: "wo-1", status: "IN_PROGRESS" }, "stockMovement.aggregate": { _sum: { quantity: 3 } } });
    await applySyncEvent(emExecucao.tx, event("StockMovementCreated", { ...consumo, workOrderId: "wo-1" }), ctx);
    expect(emExecucao.find("stockMovement", "create")).toBeDefined();
  });
});

describe("valores vêm do servidor, não do dispositivo", () => {
  const venda = {
    id: uuid("d"), number: "VB-1", customerId: null, totalCents: 5_000, paymentMethod: "DINHEIRO", note: null,
    items: [{ productId: "prod-1", quantityThousandths: 2_000, unitPriceCents: 2_500, unitCostCents: 1_000, movementId: uuid("e") }],
    receivable: { id: uuid("f"), amountCents: 5_000, paid: false }, paymentId: null, cashMovementId: null, cashSessionId: null,
  };
  const responses = { "product.findFirst": { id: "prod-1" }, "stockMovement.aggregate": { _sum: { quantity: 5 } } };

  it("PartSaleCreated: total e recebível têm de ser a soma dos itens", async () => {
    await expect(applySyncEvent(fakeTx(responses).tx, event("PartSaleCreated", { ...venda, totalCents: 1 }), ctx)).rejects.toThrow(/não bate com a soma/);
    await expect(applySyncEvent(fakeTx(responses).tx, event("PartSaleCreated", { ...venda, receivable: { ...venda.receivable, amountCents: 0 } }), ctx)).rejects.toThrow(/não bate com a soma/);
    const ok = fakeTx(responses);
    await applySyncEvent(ok.tx, event("PartSaleCreated", venda), ctx);
    expect((ok.find("financialAccount", "create")?.args.data as { amount: string }).amount).toBe("50.00");
  });

  it("QuoteApproved: recebível vale o total do orçamento no banco, ignorando amountCents", async () => {
    const { tx, find } = fakeTx({ "quote.findFirst": { id: "q-1", status: "SENT", customerId: "c-1", vehicleId: "v-1", total: "2000.00", items: [] } });
    await applySyncEvent(tx, event("QuoteApproved", {
      approvedVersion: 1, channel: "WHATSAPP", approvedAt: "2026-09-03T12:00:00.000Z",
      workOrder: { id: uuid("1"), number: "OS-9", historyId: uuid("2"), entryKm: 1 }, reservations: [], receivable: { id: uuid("3"), amountCents: 0 },
    }), ctx);
    expect((find("financialAccount", "create")?.args.data as { amount: string }).amount).toBe("2000.00");
  });

  it("QuoteCreated recusa total negativo e desconto maior que o item", async () => {
    const base = { id: uuid("4"), customerId: "c-1", vehicleId: "v-1", number: "ORC-1", validUntil: "2026-09-10", items: [{ type: "SERVICE", description: "Revisão", quantityThousandths: 1_000, unitPriceCents: 10_000, discountCents: 0 }] };
    const { tx } = fakeTx({ "vehicle.findFirst": { id: "v-1" } });
    await expect(applySyncEvent(tx, event("QuoteCreated", { ...base, totalCents: -1 }), ctx)).rejects.toThrow();
    await expect(applySyncEvent(tx, event("QuoteCreated", { ...base, totalCents: 0, items: [{ ...base.items[0], discountCents: 10_001 }] }), ctx)).rejects.toThrow(/Desconto maior/);
  });

  it("CustomerUpdated grava base + 1 calculado aqui, não o resultVersion enviado", async () => {
    const { tx, find } = fakeTx({ "customer.findFirst": { id: "c-1", syncVersion: 3 } });
    await applySyncEvent(tx, event("CustomerUpdated", { baseVersion: 3, resultVersion: 99, patch: { name: "Novo" } }), ctx);
    expect((find("customer", "update")?.args.data as { syncVersion: number }).syncVersion).toBe(4);
  });

  it("WorkOrderNotesUpdated: o responsável é quem está autenticado", async () => {
    const { tx, find } = fakeTx({ "workOrder.findFirst": { id: "wo-1" } });
    await applySyncEvent(tx, event("WorkOrderNotesUpdated", { baseVersion: 1, resultVersion: 2, mechanicNotes: "Troquei a vela", mechanicUserId: "dono-da-oficina", mechanicName: "Zé" }), ctx);
    expect((find("workOrder", "update")?.args.data as { mechanicUserId: string }).mechanicUserId).toBe("mecanico-real");
  });

  it("auditoria na hora do servidor, com a hora do dispositivo guardada em after", async () => {
    const { tx, find } = fakeTx({ "workOrder.findFirst": { id: "wo-1" } });
    await applySyncEvent(tx, event("WorkOrderNotesUpdated", { baseVersion: 1, mechanicNotes: "x" }), ctx);
    const data = find("auditLog", "create")?.args.data as { createdAt?: unknown; after: { deviceCreatedAt: string } };
    expect(data.createdAt).toBeUndefined();
    expect(data.after.deviceCreatedAt).toBe("2026-08-24T12:00:00.000Z");
  });
});

describe("mídia e dinheiro", () => {
  it("FileQueued recusa MIME fora da allowlist", async () => {
    const { tx } = fakeTx({ "workOrder.findFirst": { id: "wo-1" } });
    const base = { id: uuid("5"), entityType: "WorkOrder", entityId: "wo-1", category: "ENTRADA", localPath: "files/x.png", originalName: "x.png", sizeBytes: 10 };
    await expect(applySyncEvent(tx, event("FileQueued", { ...base, mimeType: "text/html" }), ctx)).rejects.toThrow(/mimeType/);
    await expect(applySyncEvent(tx, event("FileQueued", { ...base, mimeType: "image/heic" }), ctx)).rejects.toThrow(/mimeType/);
    await applySyncEvent(tx, event("FileQueued", { ...base, mimeType: "image/png" }), ctx);
  });

  it("PaymentReceived tranca a conta (FOR UPDATE) antes de ler o status", async () => {
    const calls: string[] = [];
    const { tx, find } = fakeTx({ "financialAccount.findFirst": { id: "acc-1", status: "OPEN" } });
    const locked = new Proxy(tx as unknown as Record<string, unknown>, {
      get: (t, k: string) => {
        if (k === "$executeRaw") return async () => { calls.push("lock"); return 1; };
        if (k === "financialAccount") calls.push("read");
        return t[k];
      },
    }) as unknown as Tx;
    await applySyncEvent(locked, event("PaymentReceived", { id: uuid("6"), accountId: "acc-1", amountCents: 100, method: "PIX", receivedAt: "2026-09-03T12:00:00.000Z" }), ctx);
    expect(calls[0]).toBe("lock");
    expect(find("payment", "create")).toBeDefined();
  });
});

// teste de uso de 2026-11-22: OS cancelada seguia cobrando o cliente e segurando as peças
describe("cancelar OS", () => {
  const cancel = (from: string, to: string) => event("WorkOrderStatusChanged", { from, to, historyId: "55555555-5555-4555-8555-555555555555" });

  it("solta as reservas do orçamento e cancela só o recebível em aberto da OS", async () => {
    const { tx, calls } = fakeTx({ "workOrder.findFirst": { id: "wo-1", status: "APPROVED", quoteId: "q-1" }, "workOrder.updateMany": { count: 1 } });
    await applySyncEvent(tx, cancel("APPROVED", "CANCELED"), ctx);
    const reservas = calls.find((c) => c.model === "stockReservation" && c.op === "updateMany");
    expect(reservas?.args).toMatchObject({ where: { organizationId: "org-1", quoteId: "q-1", active: true }, data: { active: false } });
    const conta = calls.find((c) => c.model === "financialAccount" && c.op === "updateMany");
    expect(conta?.args).toMatchObject({ where: { organizationId: "org-1", originType: "WORK_ORDER", originId: "wo-1", status: "OPEN" }, data: { status: "CANCELED" } });
  });

  it("outras transições não mexem em reserva nem em conta", async () => {
    const { tx, calls } = fakeTx({ "workOrder.findFirst": { id: "wo-1", status: "APPROVED", quoteId: "q-1" }, "workOrder.updateMany": { count: 1 } });
    await applySyncEvent(tx, cancel("APPROVED", "IN_PROGRESS"), ctx);
    expect(calls.some((c) => c.model === "stockReservation" || c.model === "financialAccount")).toBe(false);
  });
});

describe("LGPD: moto de cliente anonimizado", () => {
  it("recusa placa de volta e aceita só km", async () => {
    const vehicle = { id: "v1", syncVersion: 1, customer: { name: "Cliente anonimizado" } };
    const a = fakeTx({ "vehicle.findFirst": vehicle });
    await expect(applySyncEvent(a.tx, event("VehicleUpdated", { baseVersion: 1, patch: { plate: "ABC1D23" } }), ctx)).rejects.toThrow(/foram excluídos/);
    const b = fakeTx({ "vehicle.findFirst": vehicle });
    await applySyncEvent(b.tx, event("VehicleUpdated", { baseVersion: 1, patch: { currentKm: 1000 } }), ctx);
    expect(b.find("vehicle", "update")).toBeDefined();
  });
});
