import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { SyncSnapshot } from "../../sync/src";
import { makeNodeExecutor } from "../test/executor";
import { applyRemoteChanges } from "./apply-remote";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { createLocalProduct } from "./products";
import { bindDeviceToOrganization } from "./devices";
import { applySyncSnapshot, bootstrapFromSnapshot, needsSnapshotBootstrap } from "./snapshot";

async function pc() {
  const executor = makeNodeExecutor(new DatabaseSync(":memory:"));
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "PC", platform: "windows", appVersion: "0.1.0" });
  return { executor, ctx: { deviceId } };
}

const T = "2026-10-25T12:00:00.000Z";
const customer = (id: string, name: string) => [id, name, null, "11999990000", null, null, null, null, null, 0, 3, null, T, T];
const snapshot = (over: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  cursor: 40,
  covered: [{ id: "evt-41", sequence: 41, deviceId: "web-org-1", eventType: "CustomerCreated" }],
  tables: { customers: [customer("c-1", "Maria")] },
  generatedAt: T,
  ...over,
});

describe("carga inicial do PC novo", () => {
  it("grava as linhas como SYNCED, salva o cursor e marca os eventos cobertos para o pull pular", async () => {
    const { executor } = await pc();
    await applySyncSnapshot(executor, "org-1", snapshot());
    const [row] = await executor.select<{ name: string; version: number; sync_status: string; device_id: string }>("SELECT name, version, sync_status, device_id FROM customers WHERE id = 'c-1'");
    expect(row).toEqual({ name: "Maria", version: 3, sync_status: "SYNCED", device_id: "servidor-carga-inicial" });
    expect(await needsSnapshotBootstrap(executor)).toBe(false);
    const [cursor] = await executor.select<{ value: string }>("SELECT value FROM app_settings WHERE key = 'sync_cursor'");
    expect(cursor.value).toBe("40");

    // o evento 41 já está nas linhas: chega pelo pull e é pulado, sem duplicar nem gerar conflito
    const r = await applyRemoteChanges(executor, "org-1", [{ sequence: 41, id: "evt-41", deviceId: "web-org-1", eventType: "CustomerCreated", entityType: "Customer", entityId: "c-1", operation: "CREATE", payload: { id: "c-1", name: "Maria" }, createdAt: T }]);
    expect(r).toMatchObject({ applied: 0, skipped: 1, conflicts: 0 });
  });

  it("nunca sobrescreve linha que já existe neste PC (pode estar na fila de envio)", async () => {
    const { executor, ctx } = await pc();
    const local = await createLocalCustomer(executor, { organizationId: "org-1", name: "Nome local" }, ctx);
    await applySyncSnapshot(executor, "org-1", snapshot({ tables: { customers: [customer(local.customerId, "Nome do servidor")] } }));
    const [row] = await executor.select<{ name: string; sync_status: string }>("SELECT name, sync_status FROM customers WHERE id = ?", [local.customerId]);
    expect(row).toEqual({ name: "Nome local", sync_status: "PENDING" });
  });

  it("SKU repetido com produto feito neste PC não derruba a carga (antes o PC refazia a carga para sempre)", async () => {
    const { executor, ctx } = await pc();
    const local = await createLocalProduct(executor, { organizationId: "org-1", sku: "OLEO", name: "Óleo local", costCents: 100, priceCents: 200 }, ctx);
    const product = ["p-servidor", "OLEO", null, null, null, "Óleo do servidor", null, null, "UN", null, 100, 200, 0, null, 1, null, 1, T, T];
    await applySyncSnapshot(executor, "org-1", snapshot({ tables: { products: [product] } }));
    expect(await executor.select("SELECT id, name FROM products ORDER BY id")).toEqual([{ id: local.productId, name: "Óleo local" }]);
    expect(await needsSnapshotBootstrap(executor)).toBe(false);
  });

  it("linha fora do contrato é recusada e nada é dado como carregado", async () => {
    const { executor } = await pc();
    await expect(applySyncSnapshot(executor, "org-1", snapshot({ tables: { customers: [["c-1", "Maria"]] } }))).rejects.toThrow(/Carga inicial inválida/);
    expect(await needsSnapshotBootstrap(executor)).toBe(true);
  });

  it("carga é atômica: falha numa tabela posterior não deixa as anteriores gravadas pela metade", async () => {
    const { executor } = await pc();
    const broken = snapshot({ tables: { customers: [customer("c-1", "Maria")], vehicles: [["v-1", "cliente-que-nao-existe"]] } as SyncSnapshot["tables"] });
    await expect(applySyncSnapshot(executor, "org-1", broken)).rejects.toThrow();
    expect((await executor.select<{ n: number }>("SELECT COUNT(*) AS n FROM customers"))[0].n).toBe(0);
    expect(await needsSnapshotBootstrap(executor)).toBe(true);
  });

  it("tabela desconhecida no JSON é ignorada: o SQL só usa nomes do contrato", async () => {
    const { executor } = await pc();
    const evil = snapshot({ tables: { customers: [customer("c-1", "Maria")], "customers; DROP TABLE products": [["x"]] } as SyncSnapshot["tables"] });
    await applySyncSnapshot(executor, "org-1", evil);
    expect((await executor.select<{ n: number }>("SELECT COUNT(*) AS n FROM products"))[0].n).toBe(0);
  });

  it("PC que já puxa por cursor não refaz a carga; servidor sem a rota segue só com o pull", async () => {
    const synced = await pc();
    await synced.executor.execute("INSERT INTO app_settings (key, value, updated_at) VALUES ('sync_cursor', '12', ?)", [T]);
    let calls = 0;
    expect(await bootstrapFromSnapshot(synced.executor, "org-1", { snapshot: async () => { calls += 1; return snapshot(); } })).toBeNull();
    expect(calls).toBe(0);

    const fresh = await pc();
    expect(await bootstrapFromSnapshot(fresh.executor, "org-1", { snapshot: async () => null })).toBeNull();
    expect(await needsSnapshotBootstrap(fresh.executor)).toBe(true);
  });
});
