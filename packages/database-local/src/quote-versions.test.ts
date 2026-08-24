import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { createLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalProduct } from "./products";
import { addLocalQuoteVersion, approveLocalQuote, createLocalQuote, getLocalQuote, listLocalQuoteItems } from "./quotes";
import { getLocalStockAvailability } from "./stock";
import { createLocalVehicle } from "./vehicles";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "B", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana" }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "H", model: "CG" }, ctx);
  const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "P1", name: "Peca", costCents: 1_000, priceCents: 2_000 }, ctx);
  const quote = await createLocalQuote(executor, { organizationId: "org-1", customerId, vehicleId, userId: "u", items: [{ type: "SERVICE", description: "Mao de obra", quantityThousandths: 1_000, unitPriceCents: 5_000 }] }, ctx);
  return { db, executor, ctx, productId, quote };
}

describe("quote versions", () => {
  it("creates version 2 with new items, keeps version 1 intact and queues QuoteVersionCreated", async () => {
    const { db, executor, ctx, productId, quote } = await setup();

    const v2 = await addLocalQuoteVersion(executor, {
      organizationId: "org-1",
      quoteId: quote.quoteId,
      userId: "u",
      items: [
        { type: "SERVICE", description: "Mao de obra", quantityThousandths: 1_000, unitPriceCents: 6_000 },
        { type: "PART", description: "Peca", productId, quantityThousandths: 2_000, unitPriceCents: 2_000 },
      ],
    }, ctx);

    expect(v2).toMatchObject({ quoteVersion: 2, totalCents: 10_000 });
    expect(await getLocalQuote(executor, "org-1", quote.quoteId)).toMatchObject({ current_version: 2, total_cents: 10_000, status: "DRAFT", sync_status: "PENDING" });
    expect(await listLocalQuoteItems(executor, "org-1", quote.quoteId, 1)).toHaveLength(1);
    expect(await listLocalQuoteItems(executor, "org-1", quote.quoteId, 2)).toHaveLength(2);
    const outbox = db.prepare("SELECT payload FROM sync_outbox WHERE event_type = 'QuoteVersionCreated'").get() as { payload: string };
    expect(JSON.parse(outbox.payload)).toMatchObject({ quoteVersion: 2, totalCents: 10_000, baseVersion: 1, resultVersion: 2 });
  });

  it("approval freezes the LATEST version: items, total and reservations come from it, and new versions are then blocked", async () => {
    const { executor, ctx, productId, quote } = await setup();
    await addLocalQuoteVersion(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", items: [{ type: "PART", description: "Peca", productId, quantityThousandths: 3_000, unitPriceCents: 2_000 }] }, ctx);

    const approval = await approveLocalQuote(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, ctx);

    expect(await getLocalQuote(executor, "org-1", quote.quoteId)).toMatchObject({ status: "APPROVED", approved_version: 2 });
    expect(await getLocalStockAvailability(executor, "org-1", productId)).toMatchObject([{ reserved: 3_000 }]);
    const [wo] = await executor.select<{ total_cents: number }>("SELECT total_cents FROM work_orders WHERE id = ?", [approval.workOrderId]);
    expect(wo.total_cents).toBe(6_000);

    await expect(addLocalQuoteVersion(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", items: [{ type: "SERVICE", description: "x", quantityThousandths: 1_000, unitPriceCents: 1 }] }, ctx)).rejects.toThrow(/aprovado/i);
  });

  it("rejects a new version without items", async () => {
    const { executor, ctx, quote } = await setup();
    await expect(addLocalQuoteVersion(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", items: [] }, ctx)).rejects.toThrow(/item/);
  });
});
