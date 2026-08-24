import { calculateStockAvailability } from "../../domain/src";
import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, type LocalWriteContext } from "./entity-write";

export const stockMovementTypes = ["PURCHASE", "WORK_ORDER_CONSUMPTION", "POS_SALE", "RETURN", "WARRANTY", "ADJUSTMENT", "LOSS", "TRANSFER", "INVENTORY"] as const;
export type StockMovementType = (typeof stockMovementTypes)[number];

const mustBePositive: StockMovementType[] = ["PURCHASE", "RETURN", "WARRANTY"];
const mustBeNegative: StockMovementType[] = ["WORK_ORDER_CONSUMPTION", "POS_SALE", "LOSS"];

export type LocalStockMovementInput = {
  organizationId: string;
  productId: string;
  type: StockMovementType;
  /** Signed quantity in thousandths (e.g. 1 unit = 1000). Balance is never edited directly. */
  quantityThousandths: number;
  unitCostCents: number;
  userId: string;
  workOrderId?: string | null;
  reference?: string | null;
  note?: string | null;
  /** For corrections: the movement this one compensates. */
  compensatesMovementId?: string | null;
};

export async function createLocalStockMovement(db: LocalDbExecutor, input: LocalStockMovementInput, ctx: LocalWriteContext) {
  const q = input.quantityThousandths;
  if (!Number.isInteger(q) || !Number.isInteger(input.unitCostCents)) throw new Error("quantityThousandths and unitCostCents must be integers");
  if (mustBePositive.includes(input.type) && q <= 0) throw new Error(`${input.type} quantity must be positive`);
  if (mustBeNegative.includes(input.type) && q >= 0) throw new Error(`${input.type} quantity must be negative`);
  if (q === 0) throw new Error("quantity must not be zero");

  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "stock_movements",
      entityType: "StockMovement",
      eventType: "StockMovementCreated",
      organizationId: input.organizationId,
      kind: "event",
      row: {
        product_id: input.productId,
        work_order_id: input.workOrderId ?? null,
        type: input.type,
        quantity_thousandths: q,
        unit_cost_cents: input.unitCostCents,
        reference: input.reference ?? null,
        note: input.note ?? null,
        user_id: input.userId,
        compensates_movement_id: input.compensatesMovementId ?? null,
      },
      payload: { ...input },
    },
    ctx,
  );
  return { movementId: id, outboxEventId };
}

export type LocalStockReservationInput = {
  organizationId: string;
  productId: string;
  quoteId: string;
  quantityThousandths: number;
};

export async function reserveLocalStock(db: LocalDbExecutor, input: LocalStockReservationInput, ctx: LocalWriteContext) {
  if (!Number.isInteger(input.quantityThousandths) || input.quantityThousandths <= 0) throw new Error("reservation quantity must be a positive integer");
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "stock_reservations",
      entityType: "StockReservation",
      eventType: "StockReserved",
      organizationId: input.organizationId,
      row: { product_id: input.productId, quote_id: input.quoteId, quantity_thousandths: input.quantityThousandths, active: 1, released_at: null },
      payload: { ...input },
    },
    ctx,
  );
  return { reservationId: id, outboxEventId };
}

export type StockAvailabilityRow = { id: string; name: string; minStock: number; stock: number; reserved: number; available: number };

export async function getLocalStockAvailability(db: LocalDbExecutor, organizationId: string, productId?: string): Promise<StockAvailabilityRow[]> {
  const filter = productId ? " AND id = ?" : "";
  const params = productId ? [organizationId, productId] : [organizationId];
  const products = await db.select<{ id: string; name: string; min_stock_thousandths: number }>(
    `SELECT id, name, min_stock_thousandths FROM products WHERE organization_id = ? AND deleted_at IS NULL${filter}`,
    params,
  );
  const movements = await db.select<{ product_id: string; quantity: number }>(
    `SELECT product_id, SUM(quantity_thousandths) AS quantity FROM stock_movements WHERE organization_id = ?${productId ? " AND product_id = ?" : ""} GROUP BY product_id`,
    params,
  );
  const reservations = await db.select<{ product_id: string; quantity: number }>(
    `SELECT product_id, SUM(quantity_thousandths) AS quantity FROM stock_reservations WHERE organization_id = ? AND active = 1 AND deleted_at IS NULL${productId ? " AND product_id = ?" : ""} GROUP BY product_id`,
    params,
  );
  return calculateStockAvailability({
    products: products.map((p) => ({ id: p.id, name: p.name, minStock: p.min_stock_thousandths })),
    movements: movements.map((m) => ({ productId: m.product_id, quantity: m.quantity })),
    reservations: reservations.map((r) => ({ productId: r.product_id, quantity: r.quantity, active: true })),
  });
}

export type ConsumeStockInput = {
  organizationId: string;
  productId: string;
  workOrderId: string;
  quantityThousandths: number;
  userId: string;
  /** Item da OS que originou o consumo — usado para não dar baixa duas vezes na conclusão. */
  workOrderItemId?: string | null;
};

// Mirrors app/actions.ts consumePart: blocks when ledger balance < quantity, writes a negative movement.
export async function consumeLocalStockForWorkOrder(db: LocalDbExecutor, input: ConsumeStockInput, ctx: LocalWriteContext) {
  if (!Number.isInteger(input.quantityThousandths) || input.quantityThousandths <= 0) throw new Error("quantity must be a positive integer");
  const [workOrder] = await db.select<{ number: string; quote_id: string | null }>(
    "SELECT number, quote_id FROM work_orders WHERE organization_id = ? AND id = ? AND deleted_at IS NULL",
    [input.organizationId, input.workOrderId],
  );
  if (!workOrder) throw new Error(`Work order not found: ${input.workOrderId}`);
  const [product] = await db.select<{ cost_cents: number }>("SELECT cost_cents FROM products WHERE organization_id = ? AND id = ?", [input.organizationId, input.productId]);
  if (!product) throw new Error(`Product not found: ${input.productId}`);

  const [availability] = await getLocalStockAvailability(db, input.organizationId, input.productId);
  if ((availability?.stock ?? 0) < input.quantityThousandths) throw new Error("Estoque insuficiente.");

  const result = await createLocalStockMovement(
    db,
    {
      organizationId: input.organizationId,
      productId: input.productId,
      workOrderId: input.workOrderId,
      type: "WORK_ORDER_CONSUMPTION",
      quantityThousandths: -input.quantityThousandths,
      unitCostCents: product.cost_cents,
      userId: input.userId,
      reference: workOrder.number,
    },
    ctx,
  );

  // Abate o que saiu do que estava planejado na OS. Sem isso, o consumo manual não conta
  // contra o item e a baixa automática da conclusão sairia em DOBRO.
  await attributeToWorkOrderItems(db, input);

  if (workOrder.quote_id) {
    await db.execute(
      "UPDATE stock_reservations SET active = 0, released_at = ?, version = version + 1, sync_status = 'PENDING', updated_at = ? WHERE organization_id = ? AND quote_id = ? AND product_id = ? AND active = 1",
      [new Date().toISOString(), new Date().toISOString(), input.organizationId, workOrder.quote_id, input.productId],
    );
  }
  return result;
}

/**
 * Distribui a quantidade consumida entre os itens da OS daquele produto (em ordem, até o
 * planejado de cada um). O que exceder o planejado não é atribuído — é material extra,
 * que aparece no ledger mas não muda o plano do orçamento.
 */
async function attributeToWorkOrderItems(db: LocalDbExecutor, input: ConsumeStockInput) {
  const now = new Date().toISOString();

  if (input.workOrderItemId) {
    await db.execute(
      "UPDATE work_order_items SET consumed_thousandths = consumed_thousandths + ?, updated_at = ? WHERE id = ? AND organization_id = ?",
      [input.quantityThousandths, now, input.workOrderItemId, input.organizationId],
    );
    return;
  }

  const items = await db.select<{ id: string; quantity_thousandths: number; consumed_thousandths: number }>(
    `SELECT id, quantity_thousandths, consumed_thousandths FROM work_order_items
     WHERE organization_id = ? AND work_order_id = ? AND product_id = ? AND type = 'PART'
       AND quantity_thousandths > consumed_thousandths AND deleted_at IS NULL
     ORDER BY rowid`,
    [input.organizationId, input.workOrderId, input.productId],
  );

  let left = input.quantityThousandths;
  for (const item of items) {
    if (left <= 0) break;
    const take = Math.min(left, item.quantity_thousandths - item.consumed_thousandths);
    await db.execute(
      "UPDATE work_order_items SET consumed_thousandths = consumed_thousandths + ?, updated_at = ? WHERE id = ? AND organization_id = ?",
      [take, now, item.id, input.organizationId],
    );
    left -= take;
  }
}
