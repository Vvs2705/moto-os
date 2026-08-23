import { assertWorkOrderTransition, type WorkOrderStatusValue } from "../../domain/src";
import type { LocalDbExecutor } from "./bootstrap";
import { buildOutboxEvent, insertWithOutbox, outboxInsert, runStatements, type LocalWriteContext } from "./entity-write";

export type LocalWorkOrderInput = {
  organizationId: string;
  customerId: string;
  vehicleId: string;
  entryKm: number;
  userId: string;
  complaint?: string | null;
  quoteId?: string | null;
  expectedAt?: string | null;
};

export type LocalWorkOrderRow = {
  id: string;
  organization_id: string;
  customer_id: string;
  vehicle_id: string;
  quote_id: string | null;
  number: string;
  status: WorkOrderStatusValue;
  entry_km: number;
  complaint: string | null;
  total_cents: number;
  version: number;
  sync_status: string;
  entry_at: string;
};

export type LocalWorkOrderHistoryRow = {
  id: string;
  work_order_id: string;
  from_status: WorkOrderStatusValue | null;
  to_status: WorkOrderStatusValue;
  user_id: string;
  note: string | null;
  created_at: string;
};

// Numbers are allocated per device so two offline machines never collide; the server may assign the
// official sequential number on sync and keep this one as the local reference.
async function nextLocalWorkOrderNumber(db: LocalDbExecutor, organizationId: string, deviceId: string, now: Date) {
  const year = now.getUTCFullYear();
  const prefix = `OS-${year}-${deviceId.slice(0, 4).toUpperCase()}-`;
  const [row] = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM work_orders WHERE organization_id = ? AND created_by_device_id = ? AND number LIKE ?",
    [organizationId, deviceId, `${prefix}%`],
  );
  return `${prefix}${String((row?.n ?? 0) + 1).padStart(6, "0")}`;
}

function historyInsert(input: { id: string; organizationId: string; workOrderId: string; from: WorkOrderStatusValue | null; to: WorkOrderStatusValue; userId: string; note: string | null; deviceId: string; now: string }) {
  return {
    sql: `INSERT INTO work_order_status_history (id, organization_id, work_order_id, from_status, to_status, user_id, note, sync_status, device_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
    params: [input.id, input.organizationId, input.workOrderId, input.from, input.to, input.userId, input.note, input.deviceId, input.now],
  };
}

export async function createLocalWorkOrder(db: LocalDbExecutor, input: LocalWorkOrderInput, ctx: LocalWriteContext) {
  const now = ctx.now ?? new Date();
  const number = await nextLocalWorkOrderNumber(db, input.organizationId, ctx.deviceId, now);
  const historyId = globalThis.crypto.randomUUID();
  const status: WorkOrderStatusValue = "OPEN";

  const workOrderId = globalThis.crypto.randomUUID();
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "work_orders",
      entityType: "WorkOrder",
      eventType: "WorkOrderCreated",
      organizationId: input.organizationId,
      id: workOrderId,
      row: {
        customer_id: input.customerId,
        vehicle_id: input.vehicleId,
        quote_id: input.quoteId ?? null,
        number,
        status,
        entry_km: input.entryKm,
        complaint: input.complaint ?? null,
        entry_at: now.toISOString(),
        expected_at: input.expectedAt ?? null,
        total_cents: 0,
      },
      payload: { ...input, number, status, historyId },
      extra: [
        historyInsert({ id: historyId, organizationId: input.organizationId, workOrderId, from: null, to: status, userId: input.userId, note: null, deviceId: ctx.deviceId, now: now.toISOString() }),
      ],
    },
    { ...ctx, now },
  );

  return { workOrderId: id, number, outboxEventId };
}

export async function getLocalWorkOrder(db: LocalDbExecutor, organizationId: string, workOrderId: string) {
  const [row] = await db.select<LocalWorkOrderRow>("SELECT * FROM work_orders WHERE organization_id = ? AND id = ? AND deleted_at IS NULL", [organizationId, workOrderId]);
  return row ?? null;
}

export function listLocalWorkOrders(db: LocalDbExecutor, organizationId: string) {
  return db.select<LocalWorkOrderRow>("SELECT * FROM work_orders WHERE organization_id = ? AND deleted_at IS NULL ORDER BY entry_at DESC", [organizationId]);
}

export function listLocalWorkOrderHistory(db: LocalDbExecutor, organizationId: string, workOrderId: string) {
  return db.select<LocalWorkOrderHistoryRow>(
    "SELECT * FROM work_order_status_history WHERE organization_id = ? AND work_order_id = ? ORDER BY created_at, rowid",
    [organizationId, workOrderId],
  );
}

export type ChangeWorkOrderStatusInput = {
  organizationId: string;
  workOrderId: string;
  to: WorkOrderStatusValue;
  userId: string;
  note?: string | null;
};

// Transition is validated by packages/domain (never only in UI); update + history + outbox commit together.
export async function changeLocalWorkOrderStatus(db: LocalDbExecutor, input: ChangeWorkOrderStatusInput, ctx: LocalWriteContext) {
  const current = await getLocalWorkOrder(db, input.organizationId, input.workOrderId);
  if (!current) throw new Error(`Work order not found: ${input.workOrderId}`);
  assertWorkOrderTransition(current.status, input.to);

  const now = (ctx.now ?? new Date()).toISOString();
  const historyId = globalThis.crypto.randomUUID();
  const event = buildOutboxEvent(
    {
      organizationId: input.organizationId,
      entityType: "WorkOrder",
      entityId: input.workOrderId,
      eventType: "WorkOrderStatusChanged",
      operation: "UPDATE",
      payload: { from: current.status, to: input.to, userId: input.userId, note: input.note ?? null, version: current.version + 1, historyId },
    },
    { ...ctx, now: new Date(now) },
  );
  const completedAt = input.to === "COMPLETED" ? now : null;
  const deliveredAt = input.to === "DELIVERED" ? now : null;

  await runStatements(db, [
    {
      sql: `UPDATE work_orders SET status = ?, version = version + 1, sync_status = 'PENDING', updated_at = ?,
              completed_at = COALESCE(?, completed_at), delivered_at = COALESCE(?, delivered_at)
            WHERE id = ? AND organization_id = ? AND version = ?`,
      params: [input.to, now, completedAt, deliveredAt, input.workOrderId, input.organizationId, current.version],
    },
    historyInsert({ id: historyId, organizationId: input.organizationId, workOrderId: input.workOrderId, from: current.status, to: input.to, userId: input.userId, note: input.note ?? null, deviceId: ctx.deviceId, now }),
    outboxInsert(event),
  ]);

  const updated = await getLocalWorkOrder(db, input.organizationId, input.workOrderId);
  if (!updated || updated.version !== current.version + 1) {
    throw new Error(`Work order ${input.workOrderId} changed concurrently; reload and retry`);
  }
  return { historyId, outboxEventId: event.id, status: updated.status };
}
