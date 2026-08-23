import { createOutboxEvent, type SyncEventType } from "../../sync/src";
import type { LocalDbExecutor } from "./bootstrap";
import { runAtomically } from "./transaction";

export type LocalWriteContext = { deviceId: string; now?: Date };

export type SqlValue = string | number | null;

type InsertWithOutboxInput = {
  table: string;
  entityType: string;
  eventType: SyncEventType;
  organizationId: string;
  /** Business columns only (snake_case keys, code-owned constants); id + sync columns are added here. */
  row: Record<string, SqlValue>;
  payload: Record<string, unknown>;
};

// Pattern for every mutable entity: entity row + outbox event in one atomic execute.
export async function insertWithOutbox(db: LocalDbExecutor, input: InsertWithOutboxInput, ctx: LocalWriteContext) {
  const now = (ctx.now ?? new Date()).toISOString();
  const id = globalThis.crypto.randomUUID();
  const event = createOutboxEvent({
    organizationId: input.organizationId,
    deviceId: ctx.deviceId,
    eventType: input.eventType,
    entityType: input.entityType,
    entityId: id,
    operation: "CREATE",
    payload: { ...input.payload, id },
    now: new Date(now),
  });

  const row: Record<string, SqlValue> = {
    id,
    organization_id: input.organizationId,
    ...input.row,
    version: 1,
    sync_status: "PENDING",
    device_id: ctx.deviceId,
    created_by_device_id: ctx.deviceId,
    created_at: now,
    updated_at: now,
  };
  const columns = Object.keys(row);
  const placeholders = columns.map(() => "?").join(", ");

  await runAtomically(
    db,
    [
      `INSERT INTO ${input.table} (${columns.join(", ")}) VALUES (${placeholders})`,
      `INSERT INTO sync_outbox (id, organization_id, device_id, event_type, entity_type, entity_id, operation, payload, created_at, attempts, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PENDING')`,
    ],
    [
      ...columns.map((c) => row[c]),
      event.id, event.organizationId, event.deviceId, event.eventType, event.entityType, event.entityId, event.operation,
      JSON.stringify(event.payload), event.createdAt,
    ],
  );

  return { id, outboxEventId: event.id };
}
