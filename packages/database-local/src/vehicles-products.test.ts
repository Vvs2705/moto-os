import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalProduct, listLocalProducts } from "./products";
import { createLocalVehicle, listLocalVehicles } from "./vehicles";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Dono" }, { deviceId });
  return { db, executor, deviceId, customerId };
}

describe("local vehicles repository", () => {
  it("stores the vehicle linked to its customer and queues VehicleCreated", async () => {
    const { db, executor, deviceId, customerId } = await setup();
    const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "Honda", model: "CG 160", plate: "ABC1D23" }, { deviceId });

    expect(await listLocalVehicles(executor, "org-1", customerId)).toMatchObject([{ id: vehicleId, plate: "ABC1D23", sync_status: "PENDING" }]);
    expect(await listLocalVehicles(executor, "org-2")).toEqual([]);
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ?").get(vehicleId)).toEqual({ event_type: "VehicleCreated" });
  });

  it("rejects a vehicle for an unknown customer", async () => {
    const { executor, deviceId } = await setup();
    await expect(createLocalVehicle(executor, { organizationId: "org-1", customerId: "missing", brand: "X", model: "Y" }, { deviceId })).rejects.toThrow();
  });
});

describe("local products repository", () => {
  it("stores money as integer cents and enforces unique sku per organization", async () => {
    const { executor, deviceId } = await setup();
    await createLocalProduct(executor, { organizationId: "org-1", sku: "OLEO-10W40", name: "Oleo 10W40", costCents: 1850, priceCents: 3500 }, { deviceId });

    expect(await listLocalProducts(executor, "org-1")).toMatchObject([{ sku: "OLEO-10W40", cost_cents: 1850, price_cents: 3500, unit: "UN" }]);
    await expect(createLocalProduct(executor, { organizationId: "org-1", sku: "OLEO-10W40", name: "Dup", costCents: 1, priceCents: 1 }, { deviceId })).rejects.toThrow();
    await expect(createLocalProduct(executor, { organizationId: "org-1", sku: "X", name: "Float", costCents: 18.5, priceCents: 1 }, { deviceId })).rejects.toThrow(/Custo ou preço inválido/);
  });
});
