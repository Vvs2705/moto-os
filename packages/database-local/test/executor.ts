import { DatabaseSync } from "node:sqlite";
import type { LocalDbExecutor } from "../src/bootstrap";

// Mirrors sqlx behaviour used by @tauri-apps/plugin-sql: one execute() may carry several
// statements and the positional params are consumed in order across them.
export function makeNodeExecutor(db: DatabaseSync): LocalDbExecutor {
  return {
    async execute(sql, params = []) {
      if (params.length === 0) return db.exec(sql);
      let offset = 0;
      for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) {
        const count = (statement.match(/\?/g) ?? []).length;
        db.prepare(statement).run(...(params.slice(offset, offset + count) as never[]));
        offset += count;
      }
    },
    async select<T>(sql: string, params: unknown[] = []) {
      return db.prepare(sql).all(...(params as never[])) as T[];
    },
  };
}
