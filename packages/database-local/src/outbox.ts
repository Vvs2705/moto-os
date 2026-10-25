import { makeIdempotencyKey, outboxBackoffMs, type OutboxOperation, type SyncEventType, type SyncSummary } from "../../sync/src";
import type { LocalDbExecutor } from "./bootstrap";

export type PendingOutboxEvent = {
  id: string;
  organizationId: string;
  deviceId: string;
  eventType: SyncEventType;
  entityType: string;
  entityId: string;
  operation: OutboxOperation;
  payload: unknown;
  createdAt: string;
  attempts: number;
  idempotencyKey: string;
};

type OutboxRow = {
  id: string; organization_id: string; device_id: string; event_type: SyncEventType; entity_type: string; entity_id: string;
  operation: OutboxOperation; payload: string; created_at: string; attempts: number;
};

export async function listPendingOutbox(db: LocalDbExecutor, organizationId: string, now: Date, limit = 100): Promise<PendingOutboxEvent[]> {
  const rows = await db.select<OutboxRow>(
    `SELECT id, organization_id, device_id, event_type, entity_type, entity_id, operation, payload, created_at, attempts
     FROM sync_outbox
     WHERE organization_id = ? AND (status = 'PENDING' OR (status = 'ERROR' AND (next_retry_at IS NULL OR next_retry_at <= ?)))
     ORDER BY created_at, rowid LIMIT ?`,
    [organizationId, now.toISOString(), limit],
  );
  return rows.map((r) => ({
    id: r.id, organizationId: r.organization_id, deviceId: r.device_id, eventType: r.event_type, entityType: r.entity_type, entityId: r.entity_id,
    operation: r.operation, payload: JSON.parse(r.payload), createdAt: r.created_at, attempts: r.attempts,
    idempotencyKey: makeIdempotencyKey(r.device_id, r.id),
  }));
}

export type SyncPushAck = { id: string; status: "ACK" } | { id: string; status: "REJECTED"; error: string };

export type SyncPushTransport = {
  push(events: PendingOutboxEvent[]): Promise<SyncPushAck[]>;
};

// entity_type (as written by the repositories) -> local table whose sync_status is confirmed on ACK
const entityTables: Record<string, string> = {
  Customer: "customers", Vehicle: "vehicles", Product: "products", Quote: "quotes", WorkOrder: "work_orders", ChecklistEntry: "checklist_entries",
  StockMovement: "stock_movements", StockReservation: "stock_reservations", FinancialAccount: "financial_accounts", Payment: "payments",
  CashSession: "cash_sessions", CashMovement: "cash_movements", Media: "media", PartSale: "part_sales",
};

/** Linha confirmada no ACK: `column` é "id" ou a FK do pai (as tabelas-filho não têm id no payload). */
type AckTarget = { table: string; column: string; id: string };
const byId = (table: string, id: unknown): AckTarget[] => (typeof id === "string" ? [{ table, column: "id", id }] : []);
const byParent = (table: string, column: string, id: string): AckTarget[] => [{ table, column, id }];

// Composite events create/update rows beyond their own entity; those must be confirmed on ACK as well.
// Sem isso a linha-filha fica PENDING para sempre e todo badge por linha mente.
function derivedEntities(event: PendingOutboxEvent): AckTarget[] {
  const p = event.payload as Record<string, unknown>;
  switch (event.eventType) {
    case "QuoteCreated":
    // ponytail: varre TODOS os itens do orçamento, não só os da versão nova — os anteriores já foram
    // confirmados pelo evento deles; só mente se um evento anterior tiver sido REJEITADO.
    case "QuoteVersionCreated":
      return byParent("quote_items", "quote_id", event.entityId);
    case "QuoteApproved": {
      const wo = p.workOrder as { id: string; historyId?: string } | undefined;
      const reservations = (p.reservations as Array<{ id: string }> | undefined) ?? [];
      const receivable = p.receivable as { id: string } | undefined;
      return [
        ...(wo ? [{ table: "work_orders", column: "id", id: wo.id }, ...byParent("work_order_items", "work_order_id", wo.id), ...byId("work_order_status_history", wo.historyId)] : []),
        ...reservations.map((r) => ({ table: "stock_reservations", column: "id", id: r.id })),
        ...(receivable ? [{ table: "financial_accounts", column: "id", id: receivable.id }] : []),
      ];
    }
    case "WorkOrderCreated":
      return [...byParent("work_order_items", "work_order_id", event.entityId), ...byId("work_order_status_history", p.historyId)];
    case "WorkOrderStatusChanged":
    case "WorkOrderReopened":
      return [{ table: "work_orders", column: "id", id: event.entityId }, ...byId("work_order_status_history", p.historyId)];
    case "PartSaleCreated": {
      const items = (p.items as Array<{ movementId?: string }> | undefined) ?? [];
      const receivable = p.receivable as { id: string } | undefined;
      return [
        ...byParent("part_sale_items", "part_sale_id", event.entityId),
        ...items.flatMap((i) => byId("stock_movements", i.movementId)),
        ...(receivable ? byId("financial_accounts", receivable.id) : []),
        ...byId("payments", p.paymentId),
        ...byId("cash_movements", p.cashMovementId),
      ];
    }
    case "PaymentReceived":
    case "PaymentReversed":
      return byId("financial_accounts", p.accountId);
    case "CustomerAnonymized":
      return byParent("vehicles", "customer_id", event.entityId);
    case "CashClosed":
      return [{ table: "cash_sessions", column: "id", id: event.entityId }];
    default:
      return [];
  }
}

/**
 * Devolve à fila os eventos travados em SYNCING e diz quantos foram. Rodar na abertura do app, ANTES do
 * primeiro push: `pushLocalOutbox` marca o lote como SYNCING antes de enviar, então fechar o app, cair a
 * energia ou o WebView morrer entre a marcação e o ACK deixa a venda/OS presa para sempre (listPendingOutbox
 * só pega PENDING ou ERROR vencido) — some do servidor sem erro visível, com o indicador em "SINCRONIZANDO".
 * Reenviar é seguro: o servidor deduplica por `device_id:event_id`.
 */
export async function recoverStuckOutbox(db: LocalDbExecutor): Promise<number> {
  const [row] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM sync_outbox WHERE status = 'SYNCING'");
  const stuck = row?.n ?? 0;
  if (stuck > 0) await db.execute("UPDATE sync_outbox SET status = 'PENDING' WHERE status = 'SYNCING'");
  return stuck;
}

export type PushOutboxResult = { pushed: number; acked: number; rejected: number; transportError?: string };

// Push loop step: claim a batch (SYNCING), send it, then persist per-event outcome. SYNCED only after server ACK.
export async function pushLocalOutbox(db: LocalDbExecutor, organizationId: string, transport: SyncPushTransport, opts: { now: Date; limit?: number }): Promise<PushOutboxResult> {
  const batch = await listPendingOutbox(db, organizationId, opts.now, opts.limit);
  if (batch.length === 0) return { pushed: 0, acked: 0, rejected: 0 };
  const ids = batch.map((e) => e.id);
  const placeholders = ids.map(() => "?").join(", ");
  const nowIso = opts.now.toISOString();

  await db.execute(`UPDATE sync_outbox SET status = 'SYNCING' WHERE organization_id = ? AND id IN (${placeholders})`, [organizationId, ...ids]);

  let acks: SyncPushAck[];
  try {
    acks = await transport.push(batch);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.execute(
      `UPDATE sync_outbox SET status = 'PENDING', attempts = attempts + 1, last_error = ? WHERE organization_id = ? AND id IN (${placeholders})`,
      [message, organizationId, ...ids],
    );
    return { pushed: batch.length, acked: 0, rejected: 0, transportError: message };
  }

  const ackById = new Map(acks.map((a) => [a.id, a]));
  let acked = 0;
  let rejected = 0;
  for (const event of batch) {
    const ack = ackById.get(event.id);
    if (ack?.status === "ACK") {
      acked += 1;
      await db.execute("UPDATE sync_outbox SET status = 'SYNCED', synced_at = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?", [nowIso, event.id]);
      const table = entityTables[event.entityType];
      const targets: AckTarget[] = [...(table ? [{ table, column: "id", id: event.entityId }] : []), ...derivedEntities(event)];
      for (const t of targets) {
        await db.execute(`UPDATE ${t.table} SET sync_status = 'SYNCED', synced_at = ? WHERE ${t.column} = ? AND organization_id = ?`, [nowIso, t.id, organizationId]);
      }
    } else {
      rejected += 1;
      const error = ack?.status === "REJECTED" ? ack.error : "no acknowledgement from server";
      const retryAt = new Date(opts.now.getTime() + outboxBackoffMs(event.attempts + 1)).toISOString();
      await db.execute("UPDATE sync_outbox SET status = 'ERROR', attempts = attempts + 1, last_error = ?, next_retry_at = ? WHERE id = ?", [error, retryAt, event.id]);
    }
  }
  return { pushed: batch.length, acked, rejected };
}

export async function getLocalSyncSummary(db: LocalDbExecutor, organizationId: string): Promise<Omit<SyncSummary, "online">> {
  const [counts] = await db.select<{ pending: number; syncing: number; error: number; last_synced_at: string | null }>(
    `SELECT
       SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'SYNCING' THEN 1 ELSE 0 END) AS syncing,
       SUM(CASE WHEN status = 'ERROR' THEN 1 ELSE 0 END) AS error,
       MAX(synced_at) AS last_synced_at
     FROM sync_outbox WHERE organization_id = ?`,
    [organizationId],
  );
  return { pending: counts?.pending ?? 0, syncing: counts?.syncing ?? 0, error: counts?.error ?? 0, lastSyncedAt: counts?.last_synced_at ?? null };
}

export function listLocalOutboxErrors(db: LocalDbExecutor, organizationId: string, limit = 50) {
  return db.select<{ id: string; event_type: string; entity_type: string; entity_id: string; attempts: number; last_error: string | null; next_retry_at: string | null; created_at: string }>(
    "SELECT id, event_type, entity_type, entity_id, attempts, last_error, next_retry_at, created_at FROM sync_outbox WHERE organization_id = ? AND status = 'ERROR' ORDER BY created_at LIMIT ?",
    [organizationId, limit],
  );
}
