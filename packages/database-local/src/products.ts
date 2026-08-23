import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, type LocalWriteContext } from "./entity-write";

export type LocalProductInput = {
  organizationId: string;
  sku: string;
  name: string;
  costCents: number;
  priceCents: number;
  barcode?: string | null;
  oemCode?: string | null;
  category?: string | null;
  brand?: string | null;
  unit?: string;
  location?: string | null;
  minStockThousandths?: number;
};

export type LocalProductRow = {
  id: string;
  organization_id: string;
  sku: string;
  name: string;
  cost_cents: number;
  price_cents: number;
  unit: string;
  active: number;
  sync_status: string;
};

export async function createLocalProduct(db: LocalDbExecutor, input: LocalProductInput, ctx: LocalWriteContext) {
  if (!Number.isInteger(input.costCents) || !Number.isInteger(input.priceCents)) {
    throw new Error("costCents and priceCents must be integer cents");
  }
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "products",
      entityType: "Product",
      eventType: "ProductCreated",
      organizationId: input.organizationId,
      row: {
        sku: input.sku,
        barcode: input.barcode ?? null,
        oem_code: input.oemCode ?? null,
        name: input.name,
        category: input.category ?? null,
        brand: input.brand ?? null,
        unit: input.unit ?? "UN",
        location: input.location ?? null,
        cost_cents: input.costCents,
        price_cents: input.priceCents,
        min_stock_thousandths: input.minStockThousandths ?? 0,
        active: 1,
      },
      payload: { ...input },
    },
    ctx,
  );
  return { productId: id, outboxEventId };
}

export function listLocalProducts(db: LocalDbExecutor, organizationId: string) {
  return db.select<LocalProductRow>(
    "SELECT * FROM products WHERE organization_id = ? AND deleted_at IS NULL AND active = 1 ORDER BY name",
    [organizationId],
  );
}
