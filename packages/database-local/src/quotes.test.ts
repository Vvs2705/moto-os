import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalProduct } from "./products";
import { receiveLocalPayment, reverseLocalPayment } from "./finance";
import { approveLocalQuote, createLocalQuote, getLocalQuote, listLocalQuoteItems } from "./quotes";
import { getLocalStockAvailability } from "./stock";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, getLocalWorkOrder, listLocalWorkOrderHistory } from "./work-orders";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Dono" }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "Honda", model: "CG", currentKm: 500 }, ctx);
  const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "VELA", name: "Vela", costCents: 1000, priceCents: 2500 }, ctx);
  return { db, executor, ctx, customerId, vehicleId, productId };
}

describe("local quotes", () => {
  it("creates a DRAFT quote with version 1 items, integer totals and unit cost from product", async () => {
    const { db, executor, ctx, customerId, vehicleId, productId } = await setup();
    const { quoteId, number } = await createLocalQuote(
      executor,
      {
        organizationId: "org-1",
        customerId,
        vehicleId,
        userId: "user-1",
        items: [
          { type: "SERVICE", description: "Mao de obra", quantityThousandths: 1_000, unitPriceCents: 8_000 },
          { type: "PART", description: "Vela", productId, quantityThousandths: 2_000, unitPriceCents: 2_500 },
        ],
      },
      ctx,
    );

    expect(number).toMatch(new RegExp(`^ORC-${new Date().getUTCFullYear()}-[0-9A-F]{4}-000001$`));
    expect(await getLocalQuote(executor, "org-1", quoteId)).toMatchObject({ status: "DRAFT", current_version: 1, total_cents: 13_000 });
    expect(await listLocalQuoteItems(executor, "org-1", quoteId, 1)).toMatchObject([
      { type: "SERVICE", unit_cost_cents: 0 },
      { type: "PART", product_id: productId, unit_cost_cents: 1000 },
    ]);
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ?").get(quoteId)).toEqual({ event_type: "QuoteCreated" });
  });

  it("rejects a quote without items and a quote for a vehicle of another customer", async () => {
    const { executor, ctx, customerId, vehicleId } = await setup();
    await expect(createLocalQuote(executor, { organizationId: "org-1", customerId, vehicleId, userId: "u", items: [] }, ctx)).rejects.toThrow(/item/);
    const other = await createLocalCustomer(executor, { organizationId: "org-1", name: "Outro" }, ctx);
    await expect(createLocalQuote(executor, { organizationId: "org-1", customerId: other.customerId, vehicleId, userId: "u", items: [{ type: "SERVICE", description: "x", quantityThousandths: 1000, unitPriceCents: 1 }] }, ctx)).rejects.toThrow(/Cliente\/moto/);
  });

  it("manual approval freezes the quote and atomically creates work order, reservations and receivable", async () => {
    const { db, executor, ctx, customerId, vehicleId, productId } = await setup();
    const { quoteId } = await createLocalQuote(
      executor,
      { organizationId: "org-1", customerId, vehicleId, userId: "user-1", items: [{ type: "PART", description: "Vela", productId, quantityThousandths: 2_000, unitPriceCents: 2_500 }] },
      ctx,
    );

    const result = await approveLocalQuote(executor, { organizationId: "org-1", quoteId, userId: "user-1", channel: "PRESENCIAL" }, ctx);

    expect(await getLocalQuote(executor, "org-1", quoteId)).toMatchObject({ status: "APPROVED", approved_version: 1, approval_channel: "PRESENCIAL", version: 2 });
    expect(await getLocalWorkOrder(executor, "org-1", result.workOrderId)).toMatchObject({ status: "APPROVED", quote_id: quoteId, entry_km: 500, total_cents: 5_000 });
    expect(await listLocalWorkOrderHistory(executor, "org-1", result.workOrderId)).toMatchObject([{ from_status: null, to_status: "APPROVED" }]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM work_order_items WHERE work_order_id = ?").get(result.workOrderId)).toEqual({ n: 1 });
    expect(await getLocalStockAvailability(executor, "org-1", productId)).toMatchObject([{ reserved: 2_000 }]);
    expect(db.prepare("SELECT type, amount_cents, status, origin_type, origin_id FROM financial_accounts").get()).toEqual({ type: "RECEIVABLE", amount_cents: 5_000, status: "OPEN", origin_type: "WORK_ORDER", origin_id: result.workOrderId });
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ? ORDER BY created_at").all(quoteId).map((r) => (r as { event_type: string }).event_type)).toEqual(["QuoteCreated", "QuoteApproved"]);

    await expect(approveLocalQuote(executor, { organizationId: "org-1", quoteId, userId: "user-1", channel: "PRESENCIAL" }, ctx)).rejects.toThrow(/não pode ser aprovado/);
  });

  it("cancelar a OS solta as reservas e cancela o recebível em aberto", async () => {
    const { db, executor, ctx, customerId, vehicleId, productId } = await setup();
    const { quoteId } = await createLocalQuote(
      executor,
      { organizationId: "org-1", customerId, vehicleId, userId: "user-1", items: [{ type: "PART", description: "Vela", productId, quantityThousandths: 2_000, unitPriceCents: 2_500 }] },
      ctx,
    );
    const { workOrderId } = await approveLocalQuote(executor, { organizationId: "org-1", quoteId, userId: "user-1", channel: "PRESENCIAL" }, ctx);

    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "CANCELED", userId: "user-1" }, ctx);

    expect(await getLocalWorkOrder(executor, "org-1", workOrderId)).toMatchObject({ status: "CANCELED" });
    expect(await getLocalStockAvailability(executor, "org-1", productId)).toMatchObject([{ reserved: 0 }]);
    expect(db.prepare("SELECT status FROM financial_accounts WHERE origin_id = ?").get(workOrderId)).toEqual({ status: "CANCELED" });
  });

  it("estorno do pagamento de OS cancelada deixa a conta cancelada, não a receber", async () => {
    const { db, executor, ctx, customerId, vehicleId } = await setup();
    const { quoteId } = await createLocalQuote(executor, { organizationId: "org-1", customerId, vehicleId, userId: "u", items: [{ type: "SERVICE", description: "Revisão", quantityThousandths: 1_000, unitPriceCents: 10_000 }] }, ctx);
    const { workOrderId } = await approveLocalQuote(executor, { organizationId: "org-1", quoteId, userId: "u", channel: "PRESENCIAL" }, ctx);
    const { id: accountId } = db.prepare("SELECT id FROM financial_accounts WHERE origin_id = ?").get(workOrderId) as { id: string };
    const { paymentId } = await receiveLocalPayment(executor, { organizationId: "org-1", accountId, amountCents: 10_000, method: "PIX", userId: "u" }, ctx);
    await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "CANCELED", userId: "u" }, ctx);
    expect(db.prepare("SELECT status FROM financial_accounts WHERE id = ?").get(accountId)).toEqual({ status: "PAID" });

    await reverseLocalPayment(executor, { organizationId: "org-1", paymentId, userId: "u" }, ctx);
    expect(db.prepare("SELECT status FROM financial_accounts WHERE id = ?").get(accountId)).toEqual({ status: "CANCELED" });
  });
});

describe("natureza da peça na aprovação (CDC art. 21/70)", () => {
  async function draftWithRecondPart() {
    const base = await setup();
    const quote = await createLocalQuote(base.executor, {
      organizationId: "org-1", customerId: base.customerId, vehicleId: base.vehicleId, userId: "u",
      items: [{ type: "PART", description: "Vela recond", productId: base.productId, quantityThousandths: 1_000, unitPriceCents: 2_500, nature: "RECONDICIONADA" }],
    }, base.ctx);
    return { ...base, quoteId: quote.quoteId };
  }

  it("grava a natureza no item do orçamento", async () => {
    const { executor, quoteId } = await draftWithRecondPart();
    const [item] = await listLocalQuoteItems(executor, "org-1", quoteId, 1);
    expect(item.nature).toBe("RECONDICIONADA");
  });

  it("bloqueia aprovar peça não original SEM autorização e não deixa efeito colateral", async () => {
    const { db, executor, ctx, quoteId } = await draftWithRecondPart();
    await expect(approveLocalQuote(executor, { organizationId: "org-1", quoteId, userId: "u", channel: "PRESENCIAL" }, ctx)).rejects.toThrow(/autoriza/i);
    expect(db.prepare("SELECT status FROM quotes WHERE id = ?").get(quoteId)).toEqual({ status: "DRAFT" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM work_orders").get()).toEqual({ n: 0 });
  });

  it("aprova COM autorização, grava na OS e propaga a natureza para o item da OS", async () => {
    const { db, executor, ctx, quoteId } = await draftWithRecondPart();
    const { workOrderId } = await approveLocalQuote(executor, { organizationId: "org-1", quoteId, userId: "u", channel: "PRESENCIAL", partsAuthorization: "Cliente autorizou por telefone" }, ctx);
    expect(db.prepare("SELECT parts_authorization FROM work_orders WHERE id = ?").get(workOrderId)).toEqual({ parts_authorization: "Cliente autorizou por telefone" });
    expect(db.prepare("SELECT nature FROM work_order_items WHERE work_order_id = ?").get(workOrderId)).toEqual({ nature: "RECONDICIONADA" });
  });
});
