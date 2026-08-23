import type { LocalDbExecutor } from "./bootstrap";

// @tauri-apps/plugin-sql uses a connection pool, so BEGIN/COMMIT on separate execute() calls is not
// guaranteed to hit the same connection. Every write therefore goes out as ONE multi-statement execute.
// ponytail: ROLLBACK is best-effort; if a pooled connection is left mid-transaction, sqlx resets it on reuse.
export async function runAtomically(db: LocalDbExecutor, statements: string[], params: unknown[]) {
  const sql = ["BEGIN", ...statements, "COMMIT"].join(";\n") + ";";
  try {
    await db.execute(sql, params);
  } catch (error) {
    await db.execute("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
