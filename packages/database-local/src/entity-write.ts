import { createOutboxEvent, type OutboxOperation, type SyncEventType } from "../../sync/src";
import type { LocalDbExecutor } from "./bootstrap";
import { runAtomically } from "./transaction";

export type LocalWriteContext = { deviceId: string; now?: Date };

export type SqlValue = string | number | null;
export type SqlStatement = { sql: string; params: SqlValue[] };

type WriteWithOutboxInput = {
  table: string;
  entityType: string;
  eventType: SyncEventType;
  organizationId: string;
  /** Pre-generated UUID when other statements in `extra` must reference the new row. */
  id?: string;
  /** "entity" = mutable row (version/updated_at/deleted_at); "event" = immutable ledger row. */
  kind?: "entity" | "event";
  /** Business columns only (snake_case keys, code-owned constants); id + sync columns are added here. */
  row: Record<string, SqlValue>;
  payload: Record<string, unknown>;
  /** Extra statements that must commit together with the row (history, counters...). */
  extra?: SqlStatement[];
};

export function outboxInsert(event: ReturnType<typeof createOutboxEvent>): SqlStatement {
  return {
    sql: `INSERT INTO sync_outbox (id, organization_id, device_id, event_type, entity_type, entity_id, operation, payload, created_at, attempts, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PENDING')`,
    params: [
      event.id, event.organizationId, event.deviceId, event.eventType, event.entityType, event.entityId, event.operation,
      JSON.stringify(event.payload), event.createdAt,
    ],
  };
}

export function buildOutboxEvent(
  input: { organizationId: string; entityType: string; entityId: string; eventType: SyncEventType; operation: OutboxOperation; payload: Record<string, unknown> },
  ctx: LocalWriteContext,
) {
  return createOutboxEvent({ ...input, deviceId: ctx.deviceId, now: ctx.now ?? new Date() });
}

export async function runStatements(db: LocalDbExecutor, statements: SqlStatement[]) {
  await runAtomically(
    db,
    statements.map((s) => s.sql),
    statements.flatMap((s) => s.params),
  );
}

// Pattern for every local write: row(s) + outbox event in one atomic execute.
export async function insertWithOutbox(db: LocalDbExecutor, input: WriteWithOutboxInput, ctx: LocalWriteContext) {
  const now = (ctx.now ?? new Date()).toISOString();
  const id = input.id ?? globalThis.crypto.randomUUID();
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: input.entityType, entityId: id, eventType: input.eventType, operation: "CREATE", payload: { ...input.payload, id } },
    { ...ctx, now: new Date(now) },
  );

  const syncColumns: Record<string, SqlValue> =
    input.kind === "event"
      ? { sync_status: "PENDING", device_id: ctx.deviceId, created_at: now }
      : { version: 1, sync_status: "PENDING", device_id: ctx.deviceId, created_by_device_id: ctx.deviceId, created_at: now, updated_at: now };
  const row: Record<string, SqlValue> = { id, organization_id: input.organizationId, ...input.row, ...syncColumns };
  const columns = Object.keys(row);
  const placeholders = columns.map(() => "?").join(", ");

  await runStatements(db, [
    { sql: `INSERT INTO ${input.table} (${columns.join(", ")}) VALUES (${placeholders})`, params: columns.map((c) => row[c]) },
    ...(input.extra ?? []),
    outboxInsert(event),
  ]);

  return { id, outboxEventId: event.id, createdAt: now };
}
