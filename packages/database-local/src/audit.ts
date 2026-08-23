import type { LocalDbExecutor } from "./bootstrap";
import type { SqlStatement } from "./entity-write";

export type AuditInput = {
  organizationId: string;
  userId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
};

// Audit rows are immutable ledger events; they commit in the same batch as the action they describe.
export function auditInsert(input: AuditInput, ctx: { deviceId: string; now: string }): SqlStatement {
  return {
    sql: `INSERT INTO audit_logs (id, organization_id, user_id, action, entity, entity_id, before_json, after_json, sync_status, device_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
    params: [
      globalThis.crypto.randomUUID(), input.organizationId, input.userId, input.action, input.entity, input.entityId,
      input.before ? JSON.stringify(input.before) : null, input.after ? JSON.stringify(input.after) : null, ctx.deviceId, ctx.now,
    ],
  };
}

export function listLocalAuditLogs(db: LocalDbExecutor, organizationId: string, limit = 100) {
  return db.select<{ id: string; user_id: string | null; action: string; entity: string; entity_id: string | null; before_json: string | null; after_json: string | null; created_at: string }>(
    "SELECT id, user_id, action, entity, entity_id, before_json, after_json, created_at FROM audit_logs WHERE organization_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    [organizationId, limit],
  );
}
