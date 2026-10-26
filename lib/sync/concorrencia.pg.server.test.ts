import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applySyncEvent, type IncomingSyncEvent } from "./apply-event";
import { isTransientDbError } from "./errors";

/**
 * Concorrência do push em POSTGRES REAL (achados A2, A3, A4 e M1 de 2026-10-23). Os *.server.test.ts com
 * fakeTx nunca pegariam isto: deadlock, espera de lock e compare-and-set só existem no banco de verdade.
 *
 * Roda só com SYNC_TEST_DATABASE_URL apontando para um banco DESCARTÁVEL já com `prisma migrate deploy`
 * (nunca o de produção). Sem a variável a suíte é pulada, então `npx vitest --run` continua sem depender de banco.
 *   SYNC_TEST_DATABASE_URL=postgresql://postgres@localhost:5433/motoos_test npx vitest --run lib/sync/concorrencia
 */
const url = process.env.SYNC_TEST_DATABASE_URL;

describe.skipIf(!url)("sync em Postgres real", () => {
  let db: PrismaClient;
  const org = `org-${randomUUID()}`;
  const ctx = { organizationId: org, deviceId: randomUUID(), userId: `user-${randomUUID()}` };
  const when = "2026-10-23T12:00:00.000Z";
  const ev = (eventType: string, entityId: string, payload: unknown): IncomingSyncEvent => ({ id: randomUUID(), eventType, entityType: "X", entityId, operation: "EVENT", payload, createdAt: when });
  // o mesmo $transaction da rota de push (app/api/v1/sync/push/route.ts)
  const push = (event: IncomingSyncEvent) => db.$transaction((tx) => applySyncEvent(tx, event, ctx), { maxWait: 5_000, timeout: 10_000 });

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    await db.organization.create({ data: { id: org, name: "Oficina de teste" } });
    await db.user.create({ data: { id: ctx.userId, name: "Teste", email: `${ctx.userId}@teste.invalid`, passwordHash: "!" } });
    await db.device.create({ data: { id: ctx.deviceId, organizationId: org, name: "Balcão", platform: "test", appVersion: "0" } });
  });

  afterAll(async () => {
    await db?.organization.delete({ where: { id: org } }).catch(() => undefined);
    await db?.user.delete({ where: { id: ctx.userId } }).catch(() => undefined);
    await db?.$disconnect();
  });

  async function product(stock: number) {
    const p = await db.product.create({ data: { organizationId: org, sku: randomUUID(), name: "Peça", cost: "10.00", price: "25.00" } });
    await db.stockMovement.create({ data: { id: randomUUID(), organizationId: org, productId: p.id, type: "PURCHASE", quantity: stock.toFixed(3), unitCost: "10.00", userId: ctx.userId } });
    return p.id;
  }

  const sale = (productIds: string[]) => {
    const items = productIds.map((productId) => ({ productId, quantityThousandths: 1_000, unitPriceCents: 2_500, unitCostCents: 1_000, movementId: randomUUID() }));
    const total = items.length * 2_500;
    const id = randomUUID();
    return ev("PartSaleCreated", id, { id, number: `VB-${id.slice(0, 6)}`, customerId: null, totalCents: total, paymentMethod: "DINHEIRO", items, receivable: { id: randomUUID(), amountCents: total, paid: false }, paymentId: null, cashMovementId: null, cashSessionId: null });
  };

  it("A3: vendas de balcão simultâneas com peças em comum não entram em deadlock", async () => {
    const a = await product(100), b = await product(100), c = await product(100);
    const results = [];
    for (let round = 0; round < 15; round++) {
      // ordem direta × inversa, mais uma terceira venda cruzando — o caso que dava 39 deadlocks em 40
      results.push(...(await Promise.allSettled([push(sale([a, b, c])), push(sale([c, b, a])), push(sale([b, a]))])));
    }
    const failures = results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason));
    expect(failures).toEqual([]);
    const saldo = await db.stockMovement.aggregate({ _sum: { quantity: true }, where: { productId: a } });
    expect(Number(saldo._sum.quantity)).toBe(100 - 45);
  }, 60_000);

  it("A3: a guarda de saldo continua valendo com o lock em lote (última peça vendida uma vez só)", async () => {
    const a = await product(1), b = await product(10);
    const results = await Promise.allSettled([push(sale([a, b])), push(sale([b, a]))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/Estoque insuficiente/);
  });

  it("A4: transação que estoura o tempo esperando lock é erro TRANSITÓRIO, não rejeição", async () => {
    const a = await product(10);
    const movement = ev("StockMovementCreated", randomUUID(), { id: randomUUID(), productId: a, type: "ADJUSTMENT", quantityThousandths: -1_000, unitCostCents: 1_000 });
    // outro push segura a linha do produto por 3s; este tem 1s de transação (o Prisma não cancela a query
    // presa no lock: ela termina quando o lock solta, e aí a transação já expirou → P2028)
    const holding = db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "Product" WHERE id = ${a} FOR UPDATE`;
      await new Promise((r) => setTimeout(r, 3_000));
    }, { timeout: 15_000 });
    await new Promise((r) => setTimeout(r, 200));
    const error = await db.$transaction((tx) => applySyncEvent(tx, movement, ctx), { timeout: 1_000 }).then(() => null, (e: unknown) => e);
    await holding;
    expect(error).not.toBeNull();
    expect(isTransientDbError(error)).toBe(true);
  }, 30_000);

  it("M1: duas mudanças de status concorrentes da mesma OS — só uma é aceita", async () => {
    const customer = await db.customer.create({ data: { organizationId: org, name: "Cliente" } });
    const vehicle = await db.vehicle.create({ data: { organizationId: org, customerId: customer.id, brand: "Honda", model: "CG" } });
    for (let round = 0; round < 10; round++) {
      const wo = await db.workOrder.create({ data: { organizationId: org, customerId: customer.id, vehicleId: vehicle.id, number: `OS-${randomUUID().slice(0, 6)}`, status: "IN_PROGRESS", entryKm: 0 } });
      const results = await Promise.allSettled([
        push(ev("WorkOrderStatusChanged", wo.id, { from: "IN_PROGRESS", to: "PAUSED", historyId: randomUUID() })),
        push(ev("WorkOrderStatusChanged", wo.id, { from: "IN_PROGRESS", to: "QUALITY_CHECK", historyId: randomUUID() })),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/Conflito/);
      expect(await db.workOrderStatusHistory.count({ where: { workOrderId: wo.id } })).toBe(1);
    }
  }, 30_000);

  // A rota do cron usa o `db` de lib/db, criado no import a partir de DATABASE_URL. Só roda quando ele aponta
  // para o MESMO banco descartável: senão o cron de verdade anonimizaria/apagaria dados de outro banco.
  it.skipIf(process.env.DATABASE_URL !== url)("A2: o cron de retenção não apaga o log de sync de oficina ativa (é o bootstrap do PC novo)", async () => {
    process.env.CRON_SECRET = "segredo-de-teste";
    const old = new Date(Date.now() - 200 * 86_400_000);
    const event = { organizationId: org, deviceId: ctx.deviceId, eventType: "CustomerCreated", entityType: "Customer", entityId: "c", operation: "CREATE", payload: {}, status: "APPLIED" as const, createdAt: old, receivedAt: old };
    const ativo = await db.syncEvent.create({ data: { ...event, eventId: randomUUID(), idempotencyKey: randomUUID() } });
    // REJECTED não entra no pull (não serve ao bootstrap): continua podado em qualquer oficina
    const recusado = await db.syncEvent.create({ data: { ...event, status: "REJECTED", eventId: randomUUID(), idempotencyKey: randomUUID() } });

    const canceled = `org-${randomUUID()}`;
    const device = randomUUID();
    await db.organization.create({ data: { id: canceled, name: "Cancelada", subscriptionStatus: "CANCELED", purgeAfter: null } });
    await db.device.create({ data: { id: device, organizationId: canceled, name: "PC", platform: "test", appVersion: "0" } });
    const encerrado = await db.syncEvent.create({ data: { ...event, organizationId: canceled, deviceId: device, eventId: randomUUID(), idempotencyKey: randomUUID() } });

    try {
      const { GET } = await import("@/app/api/cron/retencao/route");
      const res = await GET(new Request("http://teste/api/cron/retencao", { headers: { authorization: "Bearer segredo-de-teste" } }));
      expect(res.status).toBe(200);
      expect(await db.syncEvent.findUnique({ where: { id: ativo.id } })).not.toBeNull();
      expect(await db.syncEvent.findUnique({ where: { id: encerrado.id } })).toBeNull();
      expect(await db.syncEvent.findUnique({ where: { id: recusado.id } })).toBeNull();
    } finally {
      await db.organization.delete({ where: { id: canceled } });
    }
  });
});
