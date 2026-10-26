import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeNodeExecutor } from "@/packages/database-local/test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "@/packages/database-local/src/bootstrap";
import { createLocalCustomer } from "@/packages/database-local/src/customers";
import { bindDeviceToOrganization } from "@/packages/database-local/src/devices";
import { pushLocalOutbox, type SyncPushTransport } from "@/packages/database-local/src/outbox";
import { createLocalProduct } from "@/packages/database-local/src/products";
import { addLocalQuoteVersion, approveLocalQuote, createLocalQuote } from "@/packages/database-local/src/quotes";
import { createLocalPartSale } from "@/packages/database-local/src/sales";
import { applySyncSnapshotStream, needsSnapshotBootstrap, readSnapshotParts } from "@/packages/database-local/src/snapshot";
import { createLocalStockMovement } from "@/packages/database-local/src/stock";
import { createLocalVehicle } from "@/packages/database-local/src/vehicles";
import type { SnapshotPart } from "@/packages/sync/src";
import { applySyncEvent, type IncomingSyncEvent } from "./apply-event";
import { rejectionMessage } from "./errors";
import { snapshotParts, SNAPSHOT_BATCH } from "./snapshot";

/**
 * Carga inicial, ids dos itens-filho e observação da OS em POSTGRES REAL, com o SQLite do app de verdade
 * (node:sqlite) dos dois lados: o PC que cria e envia, e o PC novo que baixa a carga.
 *   SYNC_TEST_DATABASE_URL=postgresql://postgres@localhost:5433/motoos_test npx vitest --run lib/sync/carga-inicial
 */
const url = process.env.SYNC_TEST_DATABASE_URL;

describe.skipIf(!url)("carga inicial em Postgres real", () => {
  let db: PrismaClient;
  const org = `org-${randomUUID()}`;
  const userId = `user-${randomUUID()}`;
  const devices: string[] = [];

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    await db.organization.create({ data: { id: org, name: "Oficina de teste" } });
    await db.user.create({ data: { id: userId, name: "Teste", email: `${userId}@teste.invalid`, passwordHash: "!" } });
  });

  afterAll(async () => {
    await db?.organization.delete({ where: { id: org } }).catch(() => undefined);
    await db?.user.delete({ where: { id: userId } }).catch(() => undefined);
    await db?.$disconnect();
  });

  async function pc() {
    const sqlite = new DatabaseSync(":memory:");
    const executor = makeNodeExecutor(sqlite);
    await initializeLocalDatabase(executor);
    const deviceId = await ensureDeviceId(executor);
    await bindDeviceToOrganization(executor, { deviceId, organizationId: org, name: "PC", platform: "windows", appVersion: "0.1.0" });
    await db.device.create({ data: { id: deviceId, organizationId: org, name: "PC", platform: "test", appVersion: "0" } });
    devices.push(deviceId);
    return { sqlite, executor, ctx: { deviceId } };
  }

  // o mesmo $transaction da rota de push (app/api/v1/sync/push/route.ts)
  const push = (deviceId: string, event: IncomingSyncEvent) => db.$transaction(async (tx) => {
    await applySyncEvent(tx, event, { organizationId: org, deviceId, userId });
    await tx.syncEvent.create({ data: { organizationId: org, deviceId, eventId: event.id, idempotencyKey: `${deviceId}:${event.id}`, eventType: event.eventType, entityType: event.entityType, entityId: event.entityId, operation: event.operation, payload: event.payload as Prisma.InputJsonValue, status: "APPLIED", createdAt: new Date(event.createdAt) } });
  });
  const transport = (deviceId: string): SyncPushTransport => ({
    async push(events) {
      const acks = [];
      for (const e of events) {
        try { await push(deviceId, e); acks.push({ id: e.id, status: "ACK" as const }); } catch (error) { acks.push({ id: e.id, status: "REJECTED" as const, error: rejectionMessage(error) }); }
      }
      return acks;
    },
  });

  const parts = () => db.$transaction(async (tx) => {
    const out: SnapshotPart[] = [];
    let rows = 0;
    for await (const part of snapshotParts(tx, org, "OWNER")) { out.push(part); if (part.type === "rows") rows += part.rows.length; }
    out.push({ type: "end", rows });
    return out;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  // NDJSON cortado em pedaços de 7 bytes, como a rede entrega
  function ndjson(list: SnapshotPart[]) {
    const bytes = new TextEncoder().encode(list.map((p) => JSON.stringify(p)).join("\n") + "\n");
    return new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } });
  }
  const count = (sqlite: DatabaseSync, table: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const ids = (sqlite: DatabaseSync, table: string) => (sqlite.prepare(`SELECT id FROM ${table} ORDER BY id`).all() as { id: string }[]).map((r) => r.id);

  it("itens-filho têm o mesmo id no PC que criou, no servidor e no PC novo — a carga não duplica nada", async () => {
    const a = await pc();
    const { customerId } = await createLocalCustomer(a.executor, { organizationId: org, name: "Ana" }, a.ctx);
    const { vehicleId } = await createLocalVehicle(a.executor, { organizationId: org, customerId, brand: "Honda", model: "CG" }, a.ctx);
    const { productId } = await createLocalProduct(a.executor, { organizationId: org, sku: `OLEO-${randomUUID()}`, name: "Óleo", costCents: 1_800, priceCents: 3_500 }, a.ctx);
    await createLocalStockMovement(a.executor, { organizationId: org, productId, type: "PURCHASE", quantityThousandths: 20_000, unitCostCents: 1_800, userId }, a.ctx);
    const oleo = { type: "PART" as const, description: "Óleo", productId, quantityThousandths: 1_000, unitPriceCents: 3_500 };
    const { quoteId } = await createLocalQuote(a.executor, { organizationId: org, customerId, vehicleId, userId, items: [oleo, { type: "SERVICE", description: "Troca", quantityThousandths: 1_000, unitPriceCents: 5_000 }] }, a.ctx);
    await addLocalQuoteVersion(a.executor, { organizationId: org, quoteId, userId, items: [oleo, oleo, { type: "SERVICE", description: "Troca", quantityThousandths: 1_000, unitPriceCents: 5_000 }] }, a.ctx);
    await approveLocalQuote(a.executor, { organizationId: org, quoteId, userId, channel: "PRESENCIAL" }, a.ctx);
    await createLocalPartSale(a.executor, { organizationId: org, userId, paymentMethod: "PIX", items: [{ productId, quantityThousandths: 1_000, unitPriceCents: 3_500 }, { productId, quantityThousandths: 2_000, unitPriceCents: 3_500 }] }, a.ctx);

    const pushed = await pushLocalOutbox(a.executor, org, transport(a.ctx.deviceId), { now: new Date(), limit: 500 });
    expect(pushed.rejected).toBe(0);

    const tables = ["quote_items", "work_order_items", "part_sale_items"] as const;
    const before = Object.fromEntries(tables.map((t) => [t, ids(a.sqlite, t)]));
    expect(before.quote_items).toHaveLength(5);
    expect(before.work_order_items).toHaveLength(3);
    expect(before.part_sale_items).toHaveLength(2);

    // servidor gravou os MESMOS ids
    expect((await db.quoteItem.findMany({ where: { quoteId }, select: { id: true }, orderBy: { id: "asc" } })).map((r) => r.id)).toEqual(before.quote_items);
    expect((await db.workOrderItem.findMany({ where: { workOrder: { organizationId: org } }, select: { id: true }, orderBy: { id: "asc" } })).map((r) => r.id)).toEqual(before.work_order_items);

    // o PC que enviou ainda não puxou nada, então baixa a carga (é o caminho do 1º sync de um PC novo que já trabalhou offline)
    const snap = await parts();
    expect(await needsSnapshotBootstrap(a.executor)).toBe(true);
    await applySyncSnapshotStream(a.executor, org, readSnapshotParts(ndjson(snap)));
    for (const t of tables) expect(ids(a.sqlite, t)).toEqual(before[t]);

    // e um PC novo, vazio, fica com exatamente os mesmos ids
    const b = await pc();
    await applySyncSnapshotStream(b.executor, org, readSnapshotParts(ndjson(snap)));
    for (const t of tables) expect(ids(b.sqlite, t)).toEqual(before[t]);
    expect(await needsSnapshotBootstrap(b.executor)).toBe(false);
  });

  it("oficina grande sai em lotes; carga cortada no meio não vale, e a próxima foto substitui as linhas velhas", async () => {
    const total = SNAPSHOT_BATCH * 2 + 500;
    await db.customer.createMany({ data: Array.from({ length: total }, (_, i) => ({ id: randomUUID(), organizationId: org, name: `Cliente ${i}` })) });
    const first = await parts();
    const customerBatches = first.filter((p) => p.type === "rows" && p.table === "customers");
    expect(customerBatches.length).toBeGreaterThanOrEqual(3);
    expect(customerBatches.every((p) => p.type === "rows" && p.rows.length <= SNAPSHOT_BATCH)).toBe(true);

    const c = await pc();
    // conexão caiu antes do `end`
    await expect(applySyncSnapshotStream(c.executor, org, readSnapshotParts(ndjson(first.slice(0, 3))))).rejects.toThrow(/interrompida/);
    expect(await needsSnapshotBootstrap(c.executor)).toBe(true);
    const partial = c.sqlite.prepare("SELECT id, name FROM customers LIMIT 1").get() as { id: string; name: string };

    // entre as tentativas o cliente muda no servidor: a foto nova tem de vencer a linha da carga cortada
    await db.customer.update({ where: { id: partial.id }, data: { name: "Nome novo", syncVersion: { increment: 1 } } });
    await applySyncSnapshotStream(c.executor, org, readSnapshotParts(ndjson(await parts())));
    expect((c.sqlite.prepare("SELECT name FROM customers WHERE id = ?").get(partial.id) as { name: string }).name).toBe("Nome novo");
    expect(count(c.sqlite, "customers")).toBe(await db.customer.count({ where: { organizationId: org } }));
    expect(await needsSnapshotBootstrap(c.executor)).toBe(false);
  });

  it("total do `end` diferente do que chegou: carga recusada", async () => {
    const d = await pc();
    const snap = await parts();
    const end = snap[snap.length - 1] as Extract<SnapshotPart, { type: "end" }>;
    await expect(applySyncSnapshotStream(d.executor, org, readSnapshotParts(ndjson([...snap.slice(0, -1), { ...end, rows: end.rows + 1 }])))).rejects.toThrow(/incompleta/);
    expect(await needsSnapshotBootstrap(d.executor)).toBe(true);
  });

  it("observação da OS: conflito só quando outra bancada mudou a MESMA observação", async () => {
    const deviceA = devices[0];
    const wo = await db.workOrder.findFirstOrThrow({ where: { organizationId: org } });
    const notes = (payload: Record<string, unknown>): IncomingSyncEvent => ({ id: randomUUID(), eventType: "WorkOrderNotesUpdated", entityType: "WorkOrder", entityId: wo.id, operation: "UPDATE", payload: { baseVersion: 1, resultVersion: 2, ...payload }, createdAt: new Date().toISOString() });
    const empty = { mechanicNotes: null, mechanicName: null };

    await push(deviceA, notes({ mechanicNotes: "Folga no rolamento", mechanicName: "Caio", previous: empty }));
    // a outra bancada partiu do texto vazio, que já não é o atual
    await expect(push(deviceA, notes({ mechanicNotes: "Trocar pastilha", mechanicName: "Zé", previous: empty }))).rejects.toThrow(/Conflito: a observação/);
    // troca de status no meio não derruba quem partiu do texto atual
    await db.workOrder.update({ where: { id: wo.id }, data: { status: "IN_PROGRESS" } });
    await push(deviceA, notes({ mechanicNotes: "Folga no rolamento; trocar pastilha", mechanicName: "Caio", previous: { mechanicNotes: "Folga no rolamento", mechanicName: "Caio" } }));
    // gravar o mesmo texto que já está lá não é conflito, mesmo partindo de outro
    await push(deviceA, notes({ mechanicNotes: "Folga no rolamento; trocar pastilha", mechanicName: "Caio", previous: empty }));
    const row = await db.workOrder.findUniqueOrThrow({ where: { id: wo.id } });
    expect(row.mechanicNotes).toBe("Folga no rolamento; trocar pastilha");
    expect(row.mechanicUserId).toBe(userId);

    // só o nome do responsável, sem texto: o servidor guarda igual ao PC, e a edição seguinte não conflita
    const current = { mechanicNotes: "Folga no rolamento; trocar pastilha", mechanicName: "Caio" };
    await push(deviceA, notes({ mechanicNotes: null, mechanicName: "João", previous: current }));
    await push(deviceA, notes({ mechanicNotes: "Revisar freio", mechanicName: "João", previous: { mechanicNotes: null, mechanicName: "João" } }));
    expect(await db.workOrder.findUniqueOrThrow({ where: { id: wo.id } })).toMatchObject({ mechanicNotes: "Revisar freio", mechanicName: "João" });
  });
});
