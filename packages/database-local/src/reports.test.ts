import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { closeLocalCash, createLocalCashMovement, openLocalCash } from "./cash";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalFinancialAccount, receiveLocalPayment } from "./finance";
import { createLocalProduct } from "./products";
import { getLocalReport } from "./reports";
import { createLocalStockMovement } from "./stock";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, createLocalWorkOrder } from "./work-orders";

describe("local reports", () => {
  it("summarizes work orders, receipts, low stock and due accounts for a period", async () => {
    const db = new DatabaseSync(":memory:");
    const executor = makeNodeExecutor(db);
    await initializeLocalDatabase(executor);
    const deviceId = await ensureDeviceId(executor);
    await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "B", platform: "windows", appVersion: "0.1.0" });
    const ctx = { deviceId };
    const jan = (day: number, hour = 12) => new Date(Date.UTC(2026, 0, day, hour));

    const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana" }, { ...ctx, now: jan(1) });
    const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "H", model: "CG" }, { ...ctx, now: jan(1) });
    const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "P1", name: "Peca", costCents: 100, priceCents: 200, minStockThousandths: 5_000 }, { ...ctx, now: jan(1) });
    await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 2_000, unitCostCents: 100, userId: "u" }, { ...ctx, now: jan(2) });

    const wo1 = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 1, userId: "u" }, { ...ctx, now: jan(5) });
    await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 2, userId: "u" }, { ...ctx, now: jan(10) });
    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId: wo1.workOrderId, to: "DIAGNOSIS", userId: "u" }, { ...ctx, now: jan(6) });

    const a1 = await createLocalFinancialAccount(executor, { organizationId: "org-1", type: "RECEIVABLE", description: "OS 1", amountCents: 10_000, dueDate: "2026-01-15", userId: "u" }, { ...ctx, now: jan(5) });
    await createLocalFinancialAccount(executor, { organizationId: "org-1", type: "RECEIVABLE", description: "OS 2", amountCents: 7_000, dueDate: "2026-01-20", userId: "u" }, { ...ctx, now: jan(10) });
    await createLocalFinancialAccount(executor, { organizationId: "org-1", type: "PAYABLE", description: "Fornecedor", amountCents: 3_000, dueDate: "2026-01-25", userId: "u" }, { ...ctx, now: jan(10) });
    await receiveLocalPayment(executor, { organizationId: "org-1", accountId: a1.accountId, amountCents: 10_000, method: "PIX", userId: "u" }, { ...ctx, now: jan(16) });

    await openLocalCash(executor, { organizationId: "org-1", openingAmountCents: 5_000, userId: "u" }, { ...ctx, now: jan(16, 8) });
    await createLocalCashMovement(executor, { organizationId: "org-1", type: "RECEIPT", description: "Recebimento", amountCents: 10_000, userId: "u" }, { ...ctx, now: jan(16, 9) });
    await closeLocalCash(executor, { organizationId: "org-1", closingCountedCents: 15_000, userId: "u" }, { ...ctx, now: jan(16, 18) });

    const report = await getLocalReport(executor, "org-1", { from: "2026-01-01", to: "2026-01-31" });

    expect(report.workOrders).toMatchObject({ total: 2, byStatus: { DIAGNOSIS: 1, OPEN: 1 } });
    expect(report.finance).toMatchObject({ receivedCents: 10_000, openReceivableCents: 7_000, openPayableCents: 3_000 });
    expect(report.cash).toMatchObject({ sessions: 1, inCents: 10_000, outCents: 0 });
    expect(report.lowStock).toMatchObject([{ id: productId, stock: 2_000, minStock: 5_000 }]);
    expect(report.customersCreated).toBe(1);

    // period filter: nothing in February
    const empty = await getLocalReport(executor, "org-1", { from: "2026-02-01", to: "2026-02-28" });
    expect(empty.workOrders.total).toBe(0);
    expect(empty.finance.receivedCents).toBe(0);
    expect(empty.cash.sessions).toBe(0);
  });
});
