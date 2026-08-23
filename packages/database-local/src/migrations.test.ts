import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { initializeLocalDatabase, type LocalDbExecutor } from "./bootstrap";
import { localMigrations } from "./migrations";

function makeExecutor(db: DatabaseSync): LocalDbExecutor {
  return {
    async execute(sql, params = []) {
      if (params.length === 0) db.exec(sql);
      else db.prepare(sql).run(...(params as never[]));
    },
    async select<T>(sql: string, params: unknown[] = []) {
      return db.prepare(sql).all(...(params as never[])) as T[];
    },
  };
}

const p0Tables = [
  "app_settings", "devices", "sync_outbox", "schema_migrations",
  "customers", "vehicles", "products", "checklist_entries",
  "quotes", "quote_items", "work_orders", "work_order_items", "work_order_status_history",
  "stock_movements", "stock_reservations",
  "financial_accounts", "payments", "cash_sessions", "cash_movements",
  "audit_logs", "media",
];

describe("local migrations", () => {
  it("applies versioned migrations once and creates every P0 table", async () => {
    const db = new DatabaseSync(":memory:");
    const executor = makeExecutor(db);

    await initializeLocalDatabase(executor);
    await initializeLocalDatabase(executor);

    const applied = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as { version: number }[];
    expect(applied.map((r) => r.version)).toEqual(localMigrations.map((m) => m.version));

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    for (const table of p0Tables) expect(tables.map((t) => t.name)).toContain(table);
  });

  it("keeps organization_id and sync columns on business tables", () => {
    const db = new DatabaseSync(":memory:");
    for (const m of localMigrations) db.exec(m.sql);

    for (const table of ["vehicles", "products", "quotes", "work_orders", "financial_accounts"]) {
      const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      expect(cols, table).toEqual(expect.arrayContaining(["organization_id", "version", "sync_status", "synced_at", "device_id", "created_by_device_id", "deleted_at"]));
    }
    for (const table of ["stock_movements", "payments", "cash_movements", "audit_logs"]) {
      const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      expect(cols, table).toEqual(expect.arrayContaining(["organization_id", "sync_status", "synced_at", "device_id"]));
      expect(cols, table).not.toContain("deleted_at");
    }
  });
});
