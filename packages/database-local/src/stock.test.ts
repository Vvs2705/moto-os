import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalProduct } from "./products";
import { consumeLocalStockForWorkOrder, createLocalStockMovement, getLocalStockAvailability, reserveLocalStock } from "./stock";
import { createLocalVehicle } from "./vehicles";
import { createLocalWorkOrder } from "./work-orders";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Dono" }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "Honda", model: "CG" }, ctx);
  const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "VELA", name: "Vela", costCents: 1000, priceCents: 2500 }, ctx);
  const { workOrderId } = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 1, userId: "user-1" }, ctx);
  // quotes repository lands in the next stack; a minimal row satisfies the reservation FK here
  db.prepare(`INSERT INTO quotes (id, organization_id, customer_id, vehicle_id, number, device_id, created_by_device_id, created_at, updated_at)
              VALUES ('quote-1', 'org-1', ?, ?, 'ORC-1', ?, ?, '2026-01-01', '2026-01-01')`).run(customerId, vehicleId, deviceId, deviceId);
  return { db, executor, ctx, productId, workOrderId };
}

describe("local stock ledger", () => {
  it("derives balance from immutable movements minus active reservations", async () => {
    const { db, executor, ctx, productId } = await setup();
    await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 10_000, unitCostCents: 1000, userId: "user-1" }, ctx);
    await reserveLocalStock(executor, { organizationId: "org-1", productId, quoteId: "quote-1", quantityThousandths: 3_000 }, ctx);

    expect(await getLocalStockAvailability(executor, "org-1")).toMatchObject([{ id: productId, stock: 10_000, reserved: 3_000, available: 7_000 }]);
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE event_type IN ('StockMovementCreated','StockReserved') ORDER BY event_type").all()).toEqual([
      { event_type: "StockMovementCreated" },
      { event_type: "StockReserved" },
    ]);
  });

  it("rejects a purchase with non-positive quantity and a consumption with non-negative quantity", async () => {
    const { executor, ctx, productId } = await setup();
    await expect(createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 0, unitCostCents: 1, userId: "u" }, ctx)).rejects.toThrow(/Compra: a quantidade deve ser positiva/);
    await expect(createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "POS_SALE", quantityThousandths: 1_000, unitCostCents: 1, userId: "u" }, ctx)).rejects.toThrow(/Venda no balcão: a quantidade deve ser negativa/);
  });

  it("consumes parts on a work order as a negative movement and blocks when stock is insufficient", async () => {
    const { db, executor, ctx, productId, workOrderId } = await setup();
    await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 2_000, unitCostCents: 1000, userId: "user-1" }, ctx);

    await consumeLocalStockForWorkOrder(executor, { organizationId: "org-1", productId, workOrderId, quantityThousandths: 1_000, userId: "user-1" }, ctx);
    expect(await getLocalStockAvailability(executor, "org-1")).toMatchObject([{ stock: 1_000 }]);
    expect(db.prepare("SELECT type, quantity_thousandths, work_order_id FROM stock_movements WHERE type = 'WORK_ORDER_CONSUMPTION'").get()).toEqual({ type: "WORK_ORDER_CONSUMPTION", quantity_thousandths: -1_000, work_order_id: workOrderId });

    await expect(consumeLocalStockForWorkOrder(executor, { organizationId: "org-1", productId, workOrderId, quantityThousandths: 5_000, userId: "user-1" }, ctx)).rejects.toThrow(/insuficiente/);
    expect(await getLocalStockAvailability(executor, "org-1")).toMatchObject([{ stock: 1_000 }]);
  });
});
