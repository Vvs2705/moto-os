import { createOutboxEvent, type OutboxOperation, type SyncEventType } from "../../sync/src";
import type { LocalDbExecutor } from "./bootstrap";
import { guardChanged, runStatements } from "./transaction";
export type { SqlStatement, SqlValue } from "./transaction";
import type { SqlStatement, SqlValue } from "./transaction";

export type LocalWriteContext = { deviceId: string; now?: Date };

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

export { runStatements };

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

// Same write as insertWithOutbox, but returned instead of executed — para quem precisa commitar
// a linha JUNTO com o lote de outra operação (a baixa de peça na conclusão da OS, por exemplo).
export function buildInsertWithOutbox(input: WriteWithOutboxInput, ctx: LocalWriteContext) {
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

  return {
    id,
    event,
    createdAt: now,
    statements: [
      { sql: `INSERT INTO ${input.table} (${columns.join(", ")}) VALUES (${placeholders})`, params: columns.map((c) => row[c]) },
      ...(input.extra ?? []),
      outboxInsert(event),
    ] as SqlStatement[],
  };
}

// Pattern for every local write: row(s) + outbox event in one atomic execute.
export async function insertWithOutbox(db: LocalDbExecutor, input: WriteWithOutboxInput, ctx: LocalWriteContext) {
  const built = buildInsertWithOutbox(input, ctx);
  await runStatements(db, built.statements);
  return { id: built.id, outboxEventId: built.event.id, createdAt: built.createdAt };
}

type UpdateWithOutboxInput = {
  table: string;
  entityType: string;
  eventType: SyncEventType;
  organizationId: string;
  id: string;
  baseVersion: number;
  /** snake_case columns to set (already validated by the repository). */
  columns: Record<string, SqlValue>;
  /** camelCase patch as sent to the server. */
  patch: Record<string, unknown>;
};

// Optimistic update: only applies when the row still is at baseVersion; the outbox event carries the patch
// plus base/result versions so the server and other devices can detect conflicts instead of overwriting.
export async function updateWithOutbox(db: LocalDbExecutor, input: UpdateWithOutboxInput, ctx: LocalWriteContext) {
  const columns = Object.keys(input.columns);
  if (columns.length === 0) throw new Error("Nenhum campo para atualizar.");
  const now = (ctx.now ?? new Date()).toISOString();
  const [current] = await db.select<{ version: number }>(
    `SELECT version FROM ${input.table} WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
    [input.id, input.organizationId],
  );
  if (!current) throw new Error(`Registro não encontrado: ${input.id}`);
  if (current.version !== input.baseVersion) throw new Error(`Versão desatualizada (local ${current.version}, esperada ${input.baseVersion}); recarregue e tente de novo.`);

  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: input.entityType, entityId: input.id, eventType: input.eventType, operation: "UPDATE",
      payload: { id: input.id, patch: input.patch, baseVersion: input.baseVersion, resultVersion: input.baseVersion + 1 } },
    { ...ctx, now: new Date(now) },
  );
  await runStatements(db, [
    {
      sql: `UPDATE ${input.table} SET ${columns.map((c) => `${c} = ?`).join(", ")}, version = version + 1, sync_status = 'PENDING', updated_at = ?
            WHERE id = ? AND organization_id = ? AND version = ?`,
      params: [...columns.map((c) => input.columns[c]), now, input.id, input.organizationId, input.baseVersion],
    },
    guardChanged(),
    outboxInsert(event),
  ]);
  return { outboxEventId: event.id, resultVersion: input.baseVersion + 1 };
}
