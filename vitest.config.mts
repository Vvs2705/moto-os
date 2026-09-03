import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // o alias "@" é o mesmo do tsconfig: sem ele os testes de lib/ não resolvem @/packages/...
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["packages/**/*.test.ts", "lib/**/*.test.ts", "apps/desktop/src/**/*.test.ts", "app/**/*.test.ts"] },
});
