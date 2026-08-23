import { defineConfig } from "vitest/config";

// Needs Postgres migrated+seeded and the Next app running (E2E_BASE_URL, default http://localhost:3000).
export default defineConfig({
  test: { include: ["tests/e2e/**/*.e2e.test.ts"], testTimeout: 60_000, fileParallelism: false },
});
