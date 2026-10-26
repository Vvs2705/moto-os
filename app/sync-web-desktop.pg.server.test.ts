import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeNodeExecutor } from "@/packages/database-local/test/executor";

/**
 * Web → desktop de ponta a ponta em Postgres REAL + SQLite real (achados ALTOS A1 e A2 de 2026-10-23):
 *  1. o que a web grava vira SyncEvent e um PC aplica pelo /pull sem conflito;
 *  2. um PC novo faz a carga inicial (/snapshot) e o pull seguinte não reaplica nada nem dá conflito;
 *  3. o mecânico não recebe dinheiro nem documento do cliente na carga.
 * Mesmo esquema das outras suítes *.pg: só roda com SYNC_TEST_DATABASE_URL (banco descartável, nunca o de produção).
 *   SYNC_TEST_DATABASE_URL=postgresql://postgres@localhost:5433/motoos_test npx vitest --run app/sync-web-desktop
 */
const url = process.env.SYNC_TEST_DATABASE_URL;
const org = `org-${randomUUID()}`, userId = `user-${randomUUID()}`, deskId = randomUUID();

const real = vi.hoisted(() => ({ db: undefined as unknown as PrismaClient, role: "OWNER" }));
vi.mock("@/lib/db", () => ({ get db() { return real.db; } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/media-storage", () => ({ mediaUrl: vi.fn(), saveMedia: vi.fn(), storedFileName: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/billing", () => ({ assertWritable: vi.fn(async () => undefined) }));
vi.mock("@/lib/session", () => ({ requireSession: async () => ({ userId, organizationId: org, role: "OWNER", name: "Dona" }), assertPermission: () => {} }));
vi.mock("@/lib/api-auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/api-auth")>()),
  authenticateDevice: async () => ({ userId, organizationId: org, deviceId: deskId, role: real.role, name: "Dona" }),
}));

const actions = await import("./actions");
const { GET: pullRoute } = await import("./api/v1/sync/pull/route");
const { GET: snapshotRoute } = await import("./api/v1/sync/snapshot/route");
const local = await import("@/packages/database-local/src");
const { webDeviceId } = await import("@/lib/sync/web-events");

const form = (v: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, x] of Object.entries(v)) for (const item of [x].flat()) fd.append(k, item);
  return fd;
};

async function sqlite() {
  const executor = makeNodeExecutor(new DatabaseSync(":memory:"));
  await local.initializeLocalDatabase(executor);
  const deviceId = await local.ensureDeviceId(executor);
  await local.bindDeviceToOrganization(executor, { deviceId, organizationId: org, name: "PC", platform: "windows", appVersion: "0.1.0" });
  return executor;
}

// o pull só entrega o que tem mais de 5s (marca d'água): o relógio do teste anda 10s à frente
const afterWatermark = <T>(fn: () => Promise<T>) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 10_000);
  return fn().finally(() => vi.useRealTimers());
};
const pullTransport = { pull: (cursor: number) => afterWatermark(async () => (await pullRoute(new Request(`http://x/api/v1/sync/pull?cursor=${cursor}&limit=500`))).json()) };
const snapshotTransport = { snapshot: () => afterWatermark(async () => (await snapshotRoute(new Request("http://x/api/v1/sync/snapshot"))).json()) };

describe.skipIf(!url)("sync web → desktop em Postgres real", () => {
  let db: PrismaClient;
  let workOrderId = "";

  beforeAll(async () => {
    db = real.db = new PrismaClient({ datasourceUrl: url });
    await db.organization.create({ data: { id: org, name: "Oficina de teste" } });
    await db.user.create({ data: { id: userId, name: "Teste", email: `${userId}@teste.invalid`, passwordHash: "!" } });
    await db.device.create({ data: { id: deskId, organizationId: org, name: "Balcão", platform: "windows", appVersion: "0.1.0" } });

    // um dia de oficina inteiro feito pela web
    await actions.createCustomer(form({ name: "Maria", document: "52998224725", phone: "11999990000" }));
    const customer = await db.customer.findFirstOrThrow({ where: { organizationId: org } });
    await actions.createVehicle(form({ customerId: customer.id, brand: "Honda", model: "CG 160", plate: "abc1d23", currentKm: "1200", displacementCc: "160" }));
    const vehicle = await db.vehicle.findFirstOrThrow({ where: { organizationId: org } });
    await actions.createProduct(form({ sku: "OLEO", name: "Óleo 10W30", cost: "20", price: "35,50", minStock: "2" }));
    const product = await db.product.findFirstOrThrow({ where: { organizationId: org } });
    await actions.addStock(form({ productId: product.id, quantity: "10", unitCost: "21" }));
    await actions.createQuote(form({ customerId: customer.id, vehicleId: vehicle.id, itemType: ["SERVICE", "PART"], description: ["Troca de óleo", "Óleo"], quantity: ["1", "1"], unitPrice: ["50", "35,50"], productId: ["", product.id] }));
    const quote = await db.quote.findFirstOrThrow({ where: { organizationId: org } });
    await actions.approveQuote(form({ quoteId: quote.id }));
    workOrderId = (await db.workOrder.findFirstOrThrow({ where: { organizationId: org } })).id;
    await actions.transitionOrder(form({ id: workOrderId, to: "IN_PROGRESS" }));
    await actions.consumePart(form({ workOrderId, productId: product.id, quantity: "1" }));
    await actions.saveChecklist(form({ workOrderId, combustivel: "1/2", signedName: "Maria" }));
    const receivable = await db.financialAccount.findFirstOrThrow({ where: { organizationId: org, originId: workOrderId } });
    await actions.markAccountPaid(form({ id: receivable.id, method: "PIX" }));
    await actions.createFinancialAccount(form({ type: "PAYABLE", description: "Aluguel", amount: "1.500", dueDate: "2026-11-05" }));
    await actions.openCash(form({ openingAmount: "100" }));
    await actions.cashMovement(form({ type: "SUPPLY", description: "Troco", amount: "50" }));
    await actions.closeCash(form({ closingCounted: "150" }));
  }, 60_000);

  afterAll(async () => {
    await db?.organization.delete({ where: { id: org } }).catch(() => undefined);
    await db?.user.delete({ where: { id: userId } }).catch(() => undefined);
    await db?.$disconnect();
  });

  it("toda escrita da web virou SyncEvent APPLIED do dispositivo web da oficina", async () => {
    const events = await db.syncEvent.findMany({ where: { organizationId: org }, orderBy: { sequence: "asc" } });
    expect(events.map((e) => e.eventType)).toEqual([
      "CustomerCreated", "VehicleCreated", "ProductCreated", "StockMovementCreated", "ProductUpdated", "QuoteCreated", "QuoteApproved",
      "WorkOrderStatusChanged", "StockMovementCreated", "ChecklistCompleted", "PaymentReceived", "FinancialAccountCreated", "CashOpened", "CashMovementCreated", "CashClosed",
    ]);
    expect(new Set(events.map((e) => `${e.status}:${e.deviceId}`))).toEqual(new Set([`APPLIED:${webDeviceId(org)}`]));
    // a regra é a do handler: pagamento de verdade, reserva liberada no consumo, total do orçamento = soma dos itens
    expect(await db.payment.count({ where: { organizationId: org } })).toBe(1);
    expect(Number((await db.quote.findFirstOrThrow({ where: { organizationId: org } })).total)).toBe(85.5);
    expect(await db.stockReservation.count({ where: { organizationId: org, active: true } })).toBe(0);
    expect((await db.vehicle.findFirstOrThrow({ where: { organizationId: org } })).displacementCc).toBe(160);
  });

  it("um PC que já sincroniza recebe tudo pelo pull, sem conflito", async () => {
    const pc = await sqlite();
    const r = await local.pullRemoteChanges(pc, org, pullTransport);
    expect(r).toMatchObject({ applied: 15, conflicts: 0, unsupported: 0 });
    const [wo] = await pc.select<{ status: string }>("SELECT status FROM work_orders WHERE id = ?", [workOrderId]);
    expect(wo.status).toBe("IN_PROGRESS");
    const [stock] = await pc.select<{ q: number }>("SELECT SUM(quantity_thousandths) AS q FROM stock_movements");
    expect(stock.q).toBe(9_000);
    const [acc] = await pc.select<{ status: string }>("SELECT status FROM financial_accounts WHERE origin_id = ?", [workOrderId]);
    expect(acc.status).toBe("PAID");
    const [product] = await pc.select<{ cost_cents: number }>("SELECT cost_cents FROM products");
    expect(product.cost_cents).toBe(2_100);
  });

  it("PC novo: carga inicial e o pull seguinte não reaplica nem gera conflito", async () => {
    const pc = await sqlite();
    expect(await local.needsSnapshotBootstrap(pc)).toBe(true);
    const boot = await local.bootstrapFromSnapshot(pc, org, snapshotTransport);
    expect(boot?.cursor).toBe((await db.syncEvent.aggregate({ _max: { sequence: true }, where: { organizationId: org } }))._max.sequence);
    expect(await local.needsSnapshotBootstrap(pc)).toBe(false);

    const count = async (table: string) => (await pc.select<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0].n;
    expect(await count("customers")).toBe(1);
    expect(await count("quote_items")).toBe(2);
    expect(await count("work_order_items")).toBe(2);
    expect(await count("work_order_status_history")).toBe(2);
    expect(await count("payments")).toBe(1);
    expect(await count("cash_movements")).toBe(1);
    const [fk] = await pc.select<{ n: number }>("SELECT COUNT(*) AS n FROM pragma_foreign_key_check");
    expect(fk.n).toBe(0);

    // novo evento depois da carga chega pelo pull; nada da carga volta
    await actions.createCustomer(form({ name: "João" }));
    const r = await local.pullRemoteChanges(pc, org, pullTransport);
    expect(r).toMatchObject({ applied: 1, conflicts: 0 });
    expect(await count("customers")).toBe(2);
  });

  it("evento recém-gravado fica coberto pela carga e o pull não o reaplica", async () => {
    await actions.createCustomer(form({ name: "Ana" })); // menos de 5s: acima do cursor, mas já nas linhas
    const pc = await sqlite();
    const snap = await (await snapshotRoute(new Request("http://x/api/v1/sync/snapshot"))).json();
    expect(snap.covered.map((e: { eventType: string }) => e.eventType)).toContain("CustomerCreated");
    await local.applySyncSnapshot(pc, org, snap);
    const r = await local.pullRemoteChanges(pc, org, pullTransport);
    expect(r).toMatchObject({ applied: 0, conflicts: 0 });
  });

  it("mecânico: carga sem dinheiro e sem documento do cliente", async () => {
    real.role = "MECHANIC";
    try {
      const pc = await sqlite();
      await local.bootstrapFromSnapshot(pc, org, snapshotTransport);
      expect((await pc.select<{ n: number }>("SELECT COUNT(*) AS n FROM financial_accounts"))[0].n).toBe(0);
      expect((await pc.select<{ n: number }>("SELECT COUNT(*) AS n FROM cash_sessions"))[0].n).toBe(0);
      const [maria] = await pc.select<{ document: string | null; phone: string }>("SELECT document, phone FROM customers WHERE name = 'Maria'");
      expect(maria).toEqual({ document: null, phone: "11999990000" });
      expect((await pc.select<{ n: number }>("SELECT COUNT(*) AS n FROM stock_movements"))[0].n).toBe(2);
      // nem o tipo do evento de dinheiro recente aparece para o mecânico
      await actions.openCash(form({ openingAmount: "10" }));
      const snap = await (await snapshotRoute(new Request("http://x/api/v1/sync/snapshot"))).json();
      expect(snap.covered.map((e: { eventType: string }) => e.eventType)).not.toContain("CashOpened");
    } finally {
      real.role = "OWNER";
    }
  });

  it("carga vem comprimida quando o cliente aceita gzip", async () => {
    const res = await snapshotRoute(new Request("http://x/api/v1/sync/snapshot", { headers: { "accept-encoding": "gzip" } }));
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const { gunzipSync } = await import("node:zlib");
    expect(JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()).tables.customers.length).toBeGreaterThan(0);
  });
});
