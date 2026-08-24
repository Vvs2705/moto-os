import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { getOpenLocalCashSession, openLocalCash } from "./cash";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { listLocalFinancialAccounts, listLocalPayments } from "./finance";
import { createLocalProduct } from "./products";
import { approveLocalQuote, createLocalQuote } from "./quotes";
import { createLocalPartSale, listLocalPartSales } from "./sales";
import { consumeLocalStockForWorkOrder, createLocalStockMovement, getLocalStockAvailability } from "./stock";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, listPendingWorkOrderParts } from "./work-orders";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana" }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "H", model: "CG" }, ctx);
  const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "OLEO", name: "Oleo 10W40", costCents: 1_800, priceCents: 3_500 }, ctx);
  await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 10_000, unitCostCents: 1_800, userId: "u" }, ctx);
  return { db, executor, ctx, customerId, vehicleId, productId };
}

describe("venda avulsa de peça (balcão, sem OS)", () => {
  it("dá baixa no estoque automaticamente e gera conta recebida no mesmo lançamento", async () => {
    const { db, executor, ctx, productId } = await setup();

    const sale = await createLocalPartSale(executor, {
      organizationId: "org-1",
      userId: "u",
      paymentMethod: "PIX",
      items: [{ productId, quantityThousandths: 2_000, unitPriceCents: 3_500 }],
    }, ctx);

    expect(sale.number).toMatch(new RegExp(`^VND-${new Date().getUTCFullYear()}-[0-9A-F]{4}-000001$`));
    expect(sale.totalCents).toBe(7_000);

    // baixa automática — sem nenhuma ação manual
    expect(await getLocalStockAvailability(executor, "org-1", productId)).toMatchObject([{ stock: 8_000, available: 8_000 }]);
    expect(db.prepare("SELECT type, quantity_thousandths FROM stock_movements WHERE type = 'POS_SALE'").get()).toEqual({ type: "POS_SALE", quantity_thousandths: -2_000 });

    // financeiro: conta já quitada e pagamento registrado
    const [account] = await listLocalFinancialAccounts(executor, "org-1");
    expect(account).toMatchObject({ type: "RECEIVABLE", amount_cents: 7_000, status: "PAID", origin_type: "PART_SALE" });
    expect(await listLocalPayments(executor, "org-1", account.id)).toMatchObject([{ amount_cents: 7_000, method: "PIX" }]);

    expect(await listLocalPartSales(executor, "org-1")).toMatchObject([{ number: sale.number, total_cents: 7_000, sync_status: "PENDING" }]);
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ?").get(sale.saleId)).toEqual({ event_type: "PartSaleCreated" });
  });

  it("lança no caixa quando há caixa aberto e o pagamento é em dinheiro", async () => {
    const { db, executor, ctx, productId } = await setup();
    await openLocalCash(executor, { organizationId: "org-1", openingAmountCents: 10_000, userId: "u" }, ctx);

    await createLocalPartSale(executor, { organizationId: "org-1", userId: "u", paymentMethod: "DINHEIRO", items: [{ productId, quantityThousandths: 1_000, unitPriceCents: 3_500 }] }, ctx);

    const session = await getOpenLocalCashSession(executor, "org-1");
    expect(db.prepare("SELECT type, amount_cents FROM cash_movements WHERE cash_session_id = ?").get(session!.id)).toEqual({ type: "SALE", amount_cents: 3_500 });
  });

  it("recusa venda sem estoque e não deixa efeito colateral", async () => {
    const { db, executor, ctx, productId } = await setup();

    await expect(createLocalPartSale(executor, { organizationId: "org-1", userId: "u", paymentMethod: "PIX", items: [{ productId, quantityThousandths: 99_000, unitPriceCents: 3_500 }] }, ctx)).rejects.toThrow(/insuficiente/i);

    expect(await getLocalStockAvailability(executor, "org-1", productId)).toMatchObject([{ stock: 10_000 }]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM part_sales").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM financial_accounts").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE type = 'POS_SALE'").get()).toEqual({ n: 0 });
  });
});

describe("baixa automática das peças da OS", () => {
  async function orderWithPart(qtyThousandths: number) {
    const base = await setup();
    const quote = await createLocalQuote(base.executor, {
      organizationId: "org-1", customerId: base.customerId, vehicleId: base.vehicleId, userId: "u",
      items: [{ type: "PART", description: "Oleo", productId: base.productId, quantityThousandths: qtyThousandths, unitPriceCents: 3_500 }],
    }, base.ctx);
    const approval = await approveLocalQuote(base.executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, base.ctx);
    return { ...base, workOrderId: approval.workOrderId };
  }

  const toCompleted = ["IN_PROGRESS", "QUALITY_CHECK", "COMPLETED"] as const;

  it("baixa as peças ao concluir a OS, libera a reserva e não duplica o que já foi consumido", async () => {
    const { db, executor, ctx, productId, workOrderId } = await orderWithPart(4_000);
    expect(await getLocalStockAvailability(executor, "org-1", productId)).toMatchObject([{ stock: 10_000, reserved: 4_000, available: 6_000 }]);

    // metade consumida manualmente durante o serviço
    await consumeLocalStockForWorkOrder(executor, { organizationId: "org-1", productId, workOrderId, quantityThousandths: 1_000, userId: "u" }, ctx);

    for (const to of toCompleted) {
      await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to, userId: "u" }, ctx);
    }

    // 4.000 no total: 1.000 manual + 3.000 automáticos ao concluir — nada duplicado
    expect(await getLocalStockAvailability(executor, "org-1", productId)).toMatchObject([{ stock: 6_000, reserved: 0, available: 6_000 }]);
    expect(db.prepare("SELECT SUM(quantity_thousandths) AS q FROM stock_movements WHERE type = 'WORK_ORDER_CONSUMPTION'").get()).toEqual({ q: -4_000 });
    expect(await listPendingWorkOrderParts(executor, "org-1", workOrderId)).toEqual([]);
  });

  it("bloqueia a conclusão quando falta estoque, nomeando a peça, sem aplicar nada", async () => {
    const { db, executor, ctx, workOrderId } = await orderWithPart(4_000);
    db.exec("DELETE FROM stock_movements WHERE type = 'PURCHASE'"); // zera o saldo

    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "IN_PROGRESS", userId: "u" }, ctx);
    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "QUALITY_CHECK", userId: "u" }, ctx);
    await expect(changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "COMPLETED", userId: "u" }, ctx)).rejects.toThrow(/Oleo/);

    expect(db.prepare("SELECT status FROM work_orders WHERE id = ?").get(workOrderId)).toEqual({ status: "QUALITY_CHECK" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE type = 'WORK_ORDER_CONSUMPTION'").get()).toEqual({ n: 0 });
  });
});

describe("natureza da peça na venda de balcão (CDC art. 21/70)", () => {
  it("bloqueia venda de peça não original SEM autorização, sem efeito colateral", async () => {
    const { db, executor, ctx, productId } = await setup();
    await expect(createLocalPartSale(executor, {
      organizationId: "org-1", userId: "u", paymentMethod: "PIX",
      items: [{ productId, quantityThousandths: 1_000, unitPriceCents: 3_500, nature: "USADA" }],
    }, ctx)).rejects.toThrow(/autoriza/i);
    expect(db.prepare("SELECT COUNT(*) AS n FROM part_sales").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE type = 'POS_SALE'").get()).toEqual({ n: 0 });
  });

  it("vende COM autorização, grava natureza no item e autorização na venda", async () => {
    const { db, executor, ctx, productId } = await setup();
    const sale = await createLocalPartSale(executor, {
      organizationId: "org-1", userId: "u", paymentMethod: "PIX", partsAuthorization: "Cliente ciente da peça usada",
      items: [{ productId, quantityThousandths: 1_000, unitPriceCents: 3_500, nature: "USADA" }],
    }, ctx);
    expect(db.prepare("SELECT parts_authorization FROM part_sales WHERE id = ?").get(sale.saleId)).toEqual({ parts_authorization: "Cliente ciente da peça usada" });
    expect(db.prepare("SELECT nature FROM part_sale_items WHERE part_sale_id = ?").get(sale.saleId)).toEqual({ nature: "USADA" });
  });

  it("peça NOVA_ORIGINAL dispensa autorização", async () => {
    const { executor, ctx, productId } = await setup();
    const sale = await createLocalPartSale(executor, {
      organizationId: "org-1", userId: "u", paymentMethod: "PIX",
      items: [{ productId, quantityThousandths: 1_000, unitPriceCents: 3_500, nature: "NOVA_ORIGINAL" }],
    }, ctx);
    expect(sale.saleId).toBeTruthy();
  });
});
