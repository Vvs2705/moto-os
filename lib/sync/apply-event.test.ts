import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { supportedSyncEventTypes } from "./apply-event";

/**
 * Um evento novo emitido pelo desktop sem handler correspondente aqui não quebra o build:
 * ele sobe, o servidor recusa com "Tipo de evento não suportado" e o dado fica preso no
 * outbox do dispositivo. Foi exatamente o que aconteceu com WorkOrderNotesUpdated.
 * Este teste transforma esse esquecimento em falha de CI.
 */
describe("cobertura de eventos de sincronização", () => {
  it("todo evento emitido pelo desktop tem handler no servidor", () => {
    const dir = join(__dirname, "..", "..", "packages", "database-local", "src");
    const emitted = new Set<string>();
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
      for (const m of readFileSync(join(dir, file), "utf8").matchAll(/eventType:\s*"([A-Za-z]+)"/g)) {
        emitted.add(m[1]);
      }
    }

    expect(emitted.size).toBeGreaterThan(10); // o scanner achou os arquivos mesmo
    const orphans = [...emitted].filter((e) => !supportedSyncEventTypes.includes(e)).sort();
    expect(orphans).toEqual([]);
  });
});
