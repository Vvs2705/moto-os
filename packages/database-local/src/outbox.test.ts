import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { getLocalSyncSummary, listPendingOutbox, pushLocalOutbox, recoverStuckOutbox, type SyncPushTransport } from "./outbox";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const a = await createLocalCustomer(executor, { organizationId: "org-1", name: "A" }, ctx);
  const b = await createLocalCustomer(executor, { organizationId: "org-1", name: "B" }, ctx);
  return { db, executor, ctx, a, b };
}

describe("local outbox service", () => {
  it("lists pending events in creation order with idempotency keys", async () => {
    const { executor, ctx, a, b } = await setup();
    const pending = await listPendingOutbox(executor, "org-1", new Date());
    expect(pending.map((e) => e.id)).toEqual([a.outboxEventId, b.outboxEventId]);
    expect(pending[0].idempotencyKey).toBe(`${ctx.deviceId}:${a.outboxEventId}`);
    expect(await getLocalSyncSummary(executor, "org-1")).toMatchObject({ pending: 2, syncing: 0, error: 0, lastSyncedAt: null });
  });

  it("marks acknowledged events SYNCED (and their entities), keeps rejected ones in ERROR with backoff", async () => {
    const { db, executor, a, b } = await setup();
    const now = new Date("2026-08-23T12:00:00.000Z");
    const transport: SyncPushTransport = {
      async push(events) {
        return events.map((e) => (e.id === a.outboxEventId ? { id: e.id, status: "ACK" as const } : { id: e.id, status: "REJECTED" as const, error: "validation failed" }));
      },
    };

    const result = await pushLocalOutbox(executor, "org-1", transport, { now });
    expect(result).toMatchObject({ pushed: 2, acked: 1, rejected: 1 });

    expect(db.prepare("SELECT status, synced_at, attempts FROM sync_outbox WHERE id = ?").get(a.outboxEventId)).toEqual({ status: "SYNCED", synced_at: now.toISOString(), attempts: 1 });
    expect(db.prepare("SELECT sync_status, synced_at FROM customers WHERE id = ?").get(a.customerId)).toEqual({ sync_status: "SYNCED", synced_at: now.toISOString() });
    expect(db.prepare("SELECT status, attempts, last_error, next_retry_at FROM sync_outbox WHERE id = ?").get(b.outboxEventId)).toEqual({
      status: "ERROR", attempts: 1, last_error: "validation failed", next_retry_at: new Date(now.getTime() + 5_000).toISOString(),
    });

    expect(await listPendingOutbox(executor, "org-1", now)).toEqual([]);
    expect((await listPendingOutbox(executor, "org-1", new Date(now.getTime() + 6_000))).map((e) => e.id)).toEqual([b.outboxEventId]);
    expect(await getLocalSyncSummary(executor, "org-1")).toMatchObject({ pending: 0, error: 1, lastSyncedAt: now.toISOString() });
  });

  it("devolve à fila o que ficou preso em SYNCING quando o app morreu antes do ACK", async () => {
    const { db, executor, a, b } = await setup();
    const now = new Date("2026-08-24T09:00:00.000Z");

    // Estado deixado no disco por um push interrompido no meio (fechar o app, queda de energia, WebView morto):
    // o lote foi marcado antes de enviar e ninguém escreveu o desfecho.
    db.exec("UPDATE sync_outbox SET status = 'SYNCING'");
    expect(await listPendingOutbox(executor, "org-1", now)).toEqual([]); // sumiu da fila — a venda nunca mais sobe

    expect(await recoverStuckOutbox(executor)).toBe(2);
    expect((await listPendingOutbox(executor, "org-1", now)).map((e) => e.id)).toEqual([a.outboxEventId, b.outboxEventId]);
    expect(await recoverStuckOutbox(executor)).toBe(0); // nada preso, nada a fazer

    const transport: SyncPushTransport = { async push(events) { return events.map((e) => ({ id: e.id, status: "ACK" as const })); } };
    expect(await pushLocalOutbox(executor, "org-1", transport, { now })).toMatchObject({ pushed: 2, acked: 2 });
  });

  it("returns every event to PENDING with an error when the transport itself fails (offline)", async () => {
    const { db, executor } = await setup();
    const transport: SyncPushTransport = { async push() { throw new Error("network down"); } };
    const result = await pushLocalOutbox(executor, "org-1", transport, { now: new Date() });
    expect(result).toMatchObject({ pushed: 2, acked: 0, rejected: 0, transportError: "network down" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE status = 'PENDING' AND attempts = 1 AND last_error = 'network down'").get()).toEqual({ n: 2 });
  });
});
