import type { PartNature } from "../../domain/src";
import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, updateWithOutbox, type LocalWriteContext } from "./entity-write";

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
  /** Natureza sugerida ao aplicar/vender esta peça (CDC art. 21). Default legal = nova original. */
  defaultNature?: PartNature;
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
  default_nature: string;
  version: number;
  sync_status: string;
};

export async function createLocalProduct(db: LocalDbExecutor, input: LocalProductInput, ctx: LocalWriteContext) {
  if (!Number.isInteger(input.costCents) || !Number.isInteger(input.priceCents)) {
    throw new Error("Custo ou preço inválido.");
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
        default_nature: input.defaultNature ?? "NOVA_ORIGINAL",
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

export type LocalProductPatch = Partial<Pick<LocalProductInput, "name" | "barcode" | "oemCode" | "category" | "brand" | "unit" | "location" | "costCents" | "priceCents" | "minStockThousandths" | "defaultNature">> & { active?: boolean };

export async function updateLocalProduct(
  db: LocalDbExecutor,
  input: { organizationId: string; productId: string; baseVersion: number; patch: LocalProductPatch },
  ctx: LocalWriteContext,
) {
  const columns: Record<string, string | number | null> = {};
  const p = input.patch;
  if (p.name !== undefined) columns.name = p.name;
  for (const [key, col] of [["barcode", "barcode"], ["oemCode", "oem_code"], ["category", "category"], ["brand", "brand"], ["location", "location"]] as const) {
    if (p[key] !== undefined) columns[col] = p[key] ?? null;
  }
  if (p.unit !== undefined) columns.unit = p.unit;
  if (p.defaultNature !== undefined) columns.default_nature = p.defaultNature;
  for (const [key, col] of [["costCents", "cost_cents"], ["priceCents", "price_cents"], ["minStockThousandths", "min_stock_thousandths"]] as const) {
    const value = p[key];
    if (value !== undefined) {
      if (!Number.isInteger(value) || value < 0) throw new Error(`${({ costCents: "Custo", priceCents: "Preço", minStockThousandths: "Estoque mínimo" } as const)[key]} inválido: use número positivo.`);
      columns[col] = value;
    }
  }
  if (p.active !== undefined) columns.active = p.active ? 1 : 0;
  if (Object.keys(columns).length === 0) throw new Error("Nenhum campo para atualizar.");
  return updateWithOutbox(
    db,
    { table: "products", entityType: "Product", eventType: "ProductUpdated", organizationId: input.organizationId, id: input.productId, baseVersion: input.baseVersion, columns, patch: p },
    ctx,
  );
}
