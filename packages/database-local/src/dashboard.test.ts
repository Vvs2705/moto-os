/**
 * O Painel não pode ter número decorativo: cada card sai de uma consulta real e muda
 * assim que a operação correspondente acontece. Estes testes provam essa ligação.
 */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCashMovement, openLocalCash } from "./cash";
import { createLocalCustomer } from "./customers";
import { getLocalDashboard } from "./dashboard";
import { bindDeviceToOrganization } from "./devices";
import { createLocalFinancialAccount, receiveLocalPayment } from "./finance";
import { createLocalProduct } from "./products";
import { approveLocalQuote, createLocalQuote } from "./quotes";
import { createLocalPartSale } from "./sales";
import { createLocalStockMovement } from "./stock";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus } from "./work-orders";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "B", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana Souza" }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "Honda", model: "CG 160", plate: "ABC1D23" }, ctx);
  const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "OLEO", name: "Oleo 10W40", costCents: 1_800, priceCents: 3_500, minStockThousandths: 5_000 }, ctx);
  return { db, executor, ctx, customerId, vehicleId, productId };
}

describe("painel", () => {
  it("começa zerado e reflete cada operação assim que ela acontece", async () => {
    const { executor, ctx, customerId, productId } = await setup();

    let panel = await getLocalDashboard(executor, "org-1");
    expect(panel.today.receivedCents).toBe(0);
    expect(panel.cash.open).toBe(false);
    expect(panel.finance.openReceivableCount).toBe(0);

    // conta a receber aparece no card de "a receber"
    const account = await createLocalFinancialAccount(executor, { organizationId: "org-1", type: "RECEIVABLE", description: "OS 1", amountCents: 25_000, dueDate: "2026-09-01", userId: "u", customerId }, ctx);
    panel = await getLocalDashboard(executor, "org-1");
    expect(panel.finance).toMatchObject({ openReceivableCents: 25_000, openReceivableCount: 1 });

    // ao receber, sai de "a receber" e entra em "faturado hoje"
    await receiveLocalPayment(executor, { organizationId: "org-1", accountId: account.accountId, amountCents: 25_000, method: "PIX", userId: "u" }, ctx);
    panel = await getLocalDashboard(executor, "org-1");
    expect(panel.finance.openReceivableCents).toBe(0);
    expect(panel.today).toMatchObject({ receivedCents: 25_000, paymentsCount: 1 });

    // abrir o caixa acende o card do caixa
    await openLocalCash(executor, { organizationId: "org-1", openingAmountCents: 10_000, userId: "u" }, ctx);
    await createLocalCashMovement(executor, { organizationId: "org-1", type: "SALE", description: "venda", amountCents: 4_000, userId: "u" }, ctx);
    panel = await getLocalDashboard(executor, "org-1");
    expect(panel.cash).toMatchObject({ open: true, expectedCents: 14_000 });

    // venda de balcão entra na contagem do dia
    await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 20_000, unitCostCents: 1_800, userId: "u" }, ctx);
    await createLocalPartSale(executor, { organizationId: "org-1", userId: "u", paymentMethod: "PIX", items: [{ productId, quantityThousandths: 1_000, unitPriceCents: 3_500 }] }, ctx);
    panel = await getLocalDashboard(executor, "org-1");
    expect(panel.today.salesCount).toBe(1);
    expect(panel.today.receivedCents).toBe(28_500);
    expect(panel.week.at(-1)!.cents).toBe(28_500);
  });

  it("conta a OS na bancada e lista o que está pronto para entrega", async () => {
    const { executor, ctx, customerId, vehicleId, productId } = await setup();
    await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 20_000, unitCostCents: 1_800, userId: "u" }, ctx);
    const quote = await createLocalQuote(executor, { organizationId: "org-1", customerId, vehicleId, userId: "u", items: [{ type: "PART", description: "Oleo", productId, quantityThousandths: 1_000, unitPriceCents: 3_500 }] }, ctx);
    const { workOrderId } = await approveLocalQuote(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, ctx);

    let panel = await getLocalDashboard(executor, "org-1");
    expect(panel.workOrders).toMatchObject({ open: 1, inShop: 0 });

    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "IN_PROGRESS", userId: "u" }, ctx);
    panel = await getLocalDashboard(executor, "org-1");
    expect(panel.workOrders.inShop).toBe(1);

    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "QUALITY_CHECK", userId: "u" }, ctx);
    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "COMPLETED", userId: "u" }, ctx);
    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "READY", userId: "u" }, ctx);

    panel = await getLocalDashboard(executor, "org-1");
    expect(panel.workOrders.readyToday).toBe(1);
    expect(panel.ready[0]).toMatchObject({ customerName: "Ana Souza", vehicle: "Honda CG 160 · ABC1D23", status: "READY" });
  });

  it("avisa quando a peça em falta está travando uma OS aberta", async () => {
    const { executor, ctx, customerId, vehicleId, productId } = await setup();
    await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 2_000, unitCostCents: 1_800, userId: "u" }, ctx);

    // sem OS dependendo: alerta é só de reposição
    let panel = await getLocalDashboard(executor, "org-1");
    expect(panel.alerts.find((a) => a.kind === "LOW_STOCK")).toBeTruthy();
    expect(panel.alerts.some((a) => a.kind === "STOCK_BLOCKING")).toBe(false);

    // com OS aprovada precisando de mais do que existe, vira bloqueio
    const quote = await createLocalQuote(executor, { organizationId: "org-1", customerId, vehicleId, userId: "u", items: [{ type: "PART", description: "Oleo", productId, quantityThousandths: 9_000, unitPriceCents: 3_500 }] }, ctx);
    await approveLocalQuote(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, ctx);

    panel = await getLocalDashboard(executor, "org-1");
    const blocking = panel.alerts.find((a) => a.kind === "STOCK_BLOCKING");
    expect(blocking).toBeTruthy();
    expect(blocking!.severity).toBe("danger");
    expect(blocking!.message).toMatch(/Oleo 10W40/);
    expect(blocking!.target).toBe("inventory");
  });
});
