/**
 * Acceptance scenario (CHATGPT_OFFLINE_FIRST_PROMPT.md "Teste de aceite obrigatório"), automated:
 * offline writes in SQLite -> restart -> push to the real API -> Postgres state, no duplicates, audit, stock, finance.
 *
 * Requires: Postgres (DATABASE_URL) migrated + seeded, and the Next app running at E2E_BASE_URL (default http://localhost:3000).
 * Run: npm run test:e2e
 */
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  approveLocalQuote, updateLocalCustomer, bindDeviceToOrganization, closeLocalCash, consumeLocalStockForWorkOrder, createLocalCashMovement, createLocalChecklistEntry,
  createLocalCustomer, createLocalProduct, createLocalQuote, createLocalStockMovement, createLocalVehicle, changeLocalWorkOrderStatus, ensureDeviceId,
  getLocalSyncSummary, initializeLocalDatabase, listLocalFinancialAccounts, openLocalCash, pushLocalOutbox, receiveLocalPayment, registerLocalMedia,
  type LocalDbExecutor, type PendingOutboxEvent,
} from "../../packages/database-local/src";
import { makeNodeExecutor } from "../../packages/database-local/test/executor";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const prisma = new PrismaClient();

function openFileDb(path: string): { db: DatabaseSync; executor: LocalDbExecutor } {
  const db = new DatabaseSync(path);
  return { db, executor: makeNodeExecutor(db) };
}

function httpTransport(token: string) {
  return {
    async push(events: PendingOutboxEvent[]) {
      const res = await fetch(`${BASE_URL}/api/v1/sync/push`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ events }) });
      if (!res.ok) throw new Error(`push failed: ${res.status} ${await res.text()}`);
      return (await res.json()).acks;
    },
  };
}

describe("offline-first acceptance: local writes -> restart -> sync -> Postgres", () => {
  const dir = mkdtempSync(join(tmpdir(), "caio-e2e-"));
  const dbPath = join(dir, "oficina.db");
  let token = "";
  let organizationId = "";
  let userId = "";
  let deviceId = "";
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const health = await fetch(`${BASE_URL}/api/v1/sync/pull`, { method: "GET" }).catch(() => null);
    if (!health) throw new Error(`Next app not reachable at ${BASE_URL}`);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("1-2. starts online and logs in, binding the device", async () => {
    const { db, executor } = openFileDb(dbPath);
    await initializeLocalDatabase(executor);
    deviceId = await ensureDeviceId(executor);

    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@caiomotos.local", password: "Admin123!", device: { id: deviceId, name: "E2E", platform: "windows", appVersion: "0.1.0" } }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    token = body.token;
    organizationId = body.session.organizationId;
    userId = body.session.userId;
    await bindDeviceToOrganization(executor, { deviceId, organizationId, name: "E2E", platform: "windows", appVersion: "0.1.0" });
    db.close();
  });

  it("3-16. works fully offline (no network used) and persists every P0 entity", async () => {
    const { db, executor } = openFileDb(dbPath);
    await initializeLocalDatabase(executor);
    expect(await ensureDeviceId(executor)).toBe(deviceId);
    const ctx = { deviceId };
    const stamp = Date.now().toString(36);

    const customer = await createLocalCustomer(executor, { organizationId, name: `Cliente E2E ${stamp}`, phone: "11988887777" }, ctx);
    const vehicle = await createLocalVehicle(executor, { organizationId, customerId: customer.customerId, brand: "Yamaha", model: "Fazer 250", plate: `E2E${stamp.slice(-4).toUpperCase()}`, currentKm: 15_000 }, ctx);
    const product = await createLocalProduct(executor, { organizationId, sku: `E2E-${stamp}`, name: "Pastilha de freio", costCents: 3_000, priceCents: 6_000 }, ctx);
    await createLocalStockMovement(executor, { organizationId, productId: product.productId, type: "PURCHASE", quantityThousandths: 5_000, unitCostCents: 3_000, userId }, ctx);
    const quote = await createLocalQuote(executor, { organizationId, customerId: customer.customerId, vehicleId: vehicle.vehicleId, userId, items: [
      { type: "SERVICE", description: "Troca de pastilhas", quantityThousandths: 1_000, unitPriceCents: 8_000 },
      { type: "PART", description: "Pastilha de freio", productId: product.productId, quantityThousandths: 2_000, unitPriceCents: 6_000 },
    ] }, ctx);
    const approval = await approveLocalQuote(executor, { organizationId, quoteId: quote.quoteId, userId, channel: "PRESENCIAL" }, ctx);
    await createLocalChecklistEntry(executor, { organizationId, workOrderId: approval.workOrderId, userId, payload: { farol: "ok", pneus: "gasto" }, signedName: "Cliente" }, ctx);
    await changeLocalWorkOrderStatus(executor, { organizationId, workOrderId: approval.workOrderId, to: "IN_PROGRESS", userId }, ctx);
    await consumeLocalStockForWorkOrder(executor, { organizationId, productId: product.productId, workOrderId: approval.workOrderId, quantityThousandths: 2_000, userId }, ctx);
    const payment = await receiveLocalPayment(executor, { organizationId, accountId: approval.accountId, amountCents: 20_000, method: "PIX", userId }, ctx);
    const cash = await openLocalCash(executor, { organizationId, openingAmountCents: 10_000, userId }, ctx);
    await createLocalCashMovement(executor, { organizationId, type: "RECEIPT", description: `Recebimento OS ${approval.workOrderNumber}`, amountCents: 20_000, userId }, ctx);
    await closeLocalCash(executor, { organizationId, closingCountedCents: 30_000, userId }, ctx);
    await registerLocalMedia(executor, { organizationId, entityType: "WorkOrder", entityId: approval.workOrderId, category: "ENTRADA", localPath: `files/${approval.workOrderId}/foto.jpg`, mimeType: "image/jpeg", originalName: "foto.jpg", sizeBytes: 1024, userId }, ctx);

    Object.assign(ids, { customer: customer.customerId, vehicle: vehicle.vehicleId, product: product.productId, quote: quote.quoteId, workOrder: approval.workOrderId, account: approval.accountId, payment: payment.paymentId, cash: cash.cashSessionId });
    expect(await getLocalSyncSummary(executor, organizationId)).toMatchObject({ pending: 14, error: 0 });
    db.close();
  });

  it("17-19. survives a restart with everything still offline", async () => {
    const { db, executor } = openFileDb(dbPath);
    await initializeLocalDatabase(executor);
    expect(await ensureDeviceId(executor)).toBe(deviceId);
    expect(db.prepare("SELECT COUNT(*) AS n FROM customers WHERE id = ?").get(ids.customer)).toEqual({ n: 1 });
    expect(db.prepare("SELECT status FROM work_orders WHERE id = ?").get(ids.workOrder)).toEqual({ status: "IN_PROGRESS" });
    expect(await getLocalSyncSummary(executor, organizationId)).toMatchObject({ pending: 14 });
    db.close();
  });

  it("20-26. reconnects, syncs, and Postgres matches without duplication", async () => {
    const { db, executor } = openFileDb(dbPath);
    const first = await pushLocalOutbox(executor, organizationId, httpTransport(token), { now: new Date() });
    expect(first).toMatchObject({ pushed: 14, acked: 14, rejected: 0 });
    expect(await getLocalSyncSummary(executor, organizationId)).toMatchObject({ pending: 0, error: 0 });

    // Re-send the same batch: server must answer ACK again and create nothing new.
    db.exec("UPDATE sync_outbox SET status = 'PENDING'");
    const second = await pushLocalOutbox(executor, organizationId, httpTransport(token), { now: new Date() });
    expect(second).toMatchObject({ pushed: 14, acked: 14, rejected: 0 });
    db.close();

    expect(await prisma.customer.count({ where: { id: ids.customer } })).toBe(1);
    expect(await prisma.vehicle.count({ where: { id: ids.vehicle } })).toBe(1);
    expect(await prisma.quote.findUnique({ where: { id: ids.quote } })).toMatchObject({ status: "APPROVED", approvedVersion: 1 });
    const wo = await prisma.workOrder.findUnique({ where: { id: ids.workOrder }, include: { items: true, statusHistory: true, checklistEntries: true } });
    expect(wo).toMatchObject({ status: "IN_PROGRESS", quoteId: ids.quote });
    expect(wo?.items).toHaveLength(2);
    expect(wo?.statusHistory.map((h) => h.toStatus)).toEqual(["APPROVED", "IN_PROGRESS"]);
    expect(wo?.checklistEntries).toHaveLength(1);

    const stock = await prisma.stockMovement.aggregate({ where: { productId: ids.product }, _sum: { quantity: true } });
    expect(Number(stock._sum.quantity)).toBe(3);
    expect(await prisma.stockMovement.count({ where: { productId: ids.product } })).toBe(2);
    expect(await prisma.stockReservation.count({ where: { quoteId: ids.quote, active: true } })).toBe(0);

    expect(await prisma.financialAccount.findUnique({ where: { id: ids.account } })).toMatchObject({ status: "PAID" });
    expect(await prisma.payment.count({ where: { financialAccountId: ids.account } })).toBe(1);
    expect(await prisma.cashSession.findUnique({ where: { id: ids.cash }, include: { movements: true } })).toMatchObject({ closingCounted: expect.anything(), movements: expect.arrayContaining([expect.objectContaining({ type: "RECEIPT" })]) });
    expect(await prisma.media.count({ where: { entityId: ids.workOrder } })).toBe(1);

    const audit = await prisma.auditLog.findMany({ where: { organizationId, entityId: { in: [ids.workOrder, ids.payment, ids.cash] } } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["sync.WorkOrderStatusChanged", "sync.PaymentReceived", "sync.CashClosed"]));
    expect(await prisma.syncEvent.count({ where: { deviceId, status: "APPLIED" } })).toBe(14);

    const { db: db2, executor: executor2 } = openFileDb(dbPath);
    const [local] = await listLocalFinancialAccounts(executor2, organizationId).then((rows) => rows.filter((r) => r.id === ids.account));
    expect(local.sync_status).toBe("SYNCED");
    db2.close();
  });

  it("offline update syncs with optimistic version and a stale update is rejected", async () => {
    const { db, executor } = openFileDb(dbPath);
    await updateLocalCustomer(executor, { organizationId, customerId: ids.customer, baseVersion: 1, patch: { phone: "11900001111", notes: "atualizado offline" } }, { deviceId });
    const push = await pushLocalOutbox(executor, organizationId, httpTransport(token), { now: new Date() });
    expect(push).toMatchObject({ pushed: 1, acked: 1, rejected: 0 });

    const remote = await prisma.customer.findUnique({ where: { id: ids.customer } });
    expect(remote).toMatchObject({ phone: "11900001111", notes: "atualizado offline", syncVersion: 2 });

    // resend: idempotent ACK, nothing double-applied
    db.exec("UPDATE sync_outbox SET status = 'PENDING' WHERE event_type = 'CustomerUpdated'");
    expect(await pushLocalOutbox(executor, organizationId, httpTransport(token), { now: new Date() })).toMatchObject({ acked: 1 });
    expect((await prisma.customer.findUnique({ where: { id: ids.customer } }))?.syncVersion).toBe(2);

    // stale edit (baseVersion already consumed on the server) must be REJECTED, not overwrite
    db.prepare("UPDATE customers SET version = 1 WHERE id = ?").run(ids.customer);
    await updateLocalCustomer(executor, { organizationId, customerId: ids.customer, baseVersion: 1, patch: { phone: "11999990000" } }, { deviceId });
    const stale = await pushLocalOutbox(executor, organizationId, httpTransport(token), { now: new Date() });
    expect(stale).toMatchObject({ pushed: 1, acked: 0, rejected: 1 });
    expect((await prisma.customer.findUnique({ where: { id: ids.customer } }))?.phone).toBe("11900001111");
    db.exec("DELETE FROM sync_outbox WHERE status = 'ERROR'");
    db.close();
  });

  it("pull exposes applied events to other devices with a cursor", async () => {
    const res = await fetch(`${BASE_URL}/api/v1/sync/pull?cursor=0`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const body = await res.json();
    // same device: its own events are excluded
    expect(body.changes.every((c: { deviceId: string }) => c.deviceId !== deviceId)).toBe(true);
    expect(typeof body.next_cursor).toBe("number");
  });
});
