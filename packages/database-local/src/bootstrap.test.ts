import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ensureDeviceId, initializeLocalDatabase, type LocalDbExecutor } from "./bootstrap";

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

describe("local database bootstrap", () => {
  it("creates schema and a persistent device id that survives restarts", async () => {
    const db = new DatabaseSync(":memory:");
    const executor = makeExecutor(db);

    await initializeLocalDatabase(executor);
    const first = await ensureDeviceId(executor);

    await initializeLocalDatabase(executor);
    const second = await ensureDeviceId(executor);

    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    expect(db.prepare("SELECT COUNT(*) AS n FROM app_settings").get()).toEqual({ n: 1 });
  });
});
