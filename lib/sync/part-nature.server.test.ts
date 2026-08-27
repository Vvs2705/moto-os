import { beforeEach, describe, expect, it, vi } from "vitest";
import { applySyncEvent, type Tx } from "./apply-event";

/**
 * Natureza da peça (CDC art. 21/70). Cada teste falha sem o conserto correspondente:
 *  (a) PartSaleCreated agora GRAVA a venda de balcão (PartSale+PartSaleItem) com a natureza — antes descartava;
 *  (b) QuoteApproved propaga a autorização de peça (partsAuthorization) para a OS gerada;
 *  (c) o portal público devolve o RÓTULO da natureza mas NUNCA a autorização (PII em auth fraca).
 *
 * ponytail: mesmo Proxy-fake dos outros *.server.test — grava chamada e devolve resposta combinada,
 * sem Postgres. Só o teste do portal precisa mockar @/lib/db, que a rota importa de verdade.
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

describe("venda de balcão com natureza da peça", () => {
  it("PartSaleCreated grava PartSale + PartSaleItem carregando a natureza e a autorização", async () => {
    const { tx, find } = fakeTx({
      "product.findFirst": { id: "prod-1" },
      "stockMovement.aggregate": { _sum: { quantity: 5 } },
    });

    await applySyncEvent(
      tx,
      event("PartSaleCreated", {
        id: "33333333-3333-4333-8333-333333333333",
        number: "VB-2026-000001",
        customerId: null,
        totalCents: 5_000,
        paymentMethod: "DINHEIRO",
        note: null,
        partsAuthorization: "Cliente autorizou peça usada no balcão",
        items: [
          { productId: "prod-1", quantityThousandths: 1_000, unitPriceCents: 5_000, unitCostCents: 2_000, movementId: "44444444-4444-4444-8444-444444444444", description: "Retrovisor usado", nature: "USADA" },
        ],
        receivable: { id: "55555555-5555-4555-8555-555555555555", amountCents: 5_000, paid: false },
        paymentId: null,
        cashMovementId: null,
        cashSessionId: null,
      }),
      ctx,
    );

    const sale = find("partSale", "create")?.args.data as { partsAuthorization: string; userId: string; items: { create: { nature: string }[] } };
    expect(sale).toBeDefined();
    expect(sale.partsAuthorization).toBe("Cliente autorizou peça usada no balcão");
    expect(sale.userId).toBe("mecanico-real"); // autoria do token, nunca do payload
    expect(sale.items.create[0].nature).toBe("USADA");
  });
});

describe("aprovação de orçamento propaga a autorização de peça", () => {
  it("QuoteApproved leva partsAuthorization e a natureza dos itens para a OS", async () => {
    const { tx, find } = fakeTx({
      "quote.findFirst": {
        id: "q-1", status: "SENT", customerId: "c-1", vehicleId: "v-1", total: "100.00",
        items: [{ version: 1, type: "PART", description: "Pastilha recondicionada", productId: "prod-1", quantity: "1.000", unitPrice: "50.00", unitCost: "20.00", nature: "RECONDICIONADA" }],
      },
    });

    await applySyncEvent(
      tx,
      event("QuoteApproved", {
        approvedVersion: 1, channel: "WHATSAPP", approvedAt: "2026-08-24T12:00:00.000Z",
        partsAuthorization: "Cliente autorizou peça recondicionada por WhatsApp",
        workOrder: { id: "66666666-6666-4666-8666-666666666666", number: "OS-2026-000009", historyId: "77777777-7777-4777-8777-777777777777", entryKm: 100 },
        reservations: [],
        receivable: { id: "88888888-8888-4888-8888-888888888888", amountCents: 10_000 },
      }),
      ctx,
    );

    const wo = find("workOrder", "create")?.args.data as { partsAuthorization: string; items: { create: { nature: string }[] } };
    expect(wo.partsAuthorization).toBe("Cliente autorizou peça recondicionada por WhatsApp");
    expect(wo.items.create[0].nature).toBe("RECONDICIONADA");
  });
});

// ---- Portal público: rótulo da natureza sim, autorização não. ----
const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ db: { workOrder: { findMany: (...a: unknown[]) => findMany(...a) } } }));
const { POST } = await import("@/app/api/portal/consulta/route");

const CPF = "52998224725"; // dígitos verificadores válidos
const SEGREDO = "Cliente autorizou peça recondicionada — só a oficina vê";

function finishedWorkOrder() {
  const at = new Date("2026-08-20T10:00:00.000Z");
  const dec = (s: string) => ({ toString: () => s, abs: () => ({ toString: () => s }) });
  return {
    organizationId: "o-1",
    number: "OS-2026-000001",
    status: "COMPLETED",
    entryAt: at,
    completedAt: at,
    deliveredAt: null,
    complaint: "Freio",
    total: dec("120.00"),
    partsAuthorization: SEGREDO, // presente na linha; NÃO pode vazar na resposta
    mechanicName: null,
    customer: { name: "Fulano de Tal", document: CPF },
    vehicle: { brand: "Honda", model: "CG 160", plate: "ABC1D23", modelYear: 2024 },
    organization: { name: "Oficina", phone: null, whatsapp: null, address: null },
    statusHistory: [{ toStatus: "OPEN", createdAt: at }],
    items: [{ type: "PART", description: "Pastilha", productId: "prod-1", quantity: dec("1.000"), unitPrice: dec("50.00"), nature: "RECONDICIONADA" }],
    stockMovements: [{ productId: "prod-1", product: { name: "Pastilha" }, quantity: dec("1.000"), createdAt: at }],
  };
}

beforeEach(() => findMany.mockReset());

describe("portal do cliente e a natureza da peça", () => {
  it("expõe o rótulo da natureza nos itens e peças, e não vaza a autorização", async () => {
    findMany.mockResolvedValue([finishedWorkOrder()]);

    const response = await POST(new Request("http://localhost/api/portal/consulta", {
      method: "POST",
      body: JSON.stringify({ cpf: CPF, workOrderNumber: "OS-2026-000001" }),
    }));
    const body = await response.json();

    expect(body.items[0].nature).toBe("Recondicionada");
    expect(body.partsReplaced[0].nature).toBe("Recondicionada");

    const raw = JSON.stringify(body);
    expect(raw).not.toContain("partsAuthorization");
    expect(raw).not.toContain("parts_authorization");
    expect(raw).not.toContain(SEGREDO);
  });
});
