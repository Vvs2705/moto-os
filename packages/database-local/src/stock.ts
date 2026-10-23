import { calculateStockAvailability, stockMovementTypeLabel } from "../../domain/src";
import type { LocalDbExecutor } from "./bootstrap";
import { buildInsertWithOutbox, insertWithOutbox, runStatements, type LocalWriteContext } from "./entity-write";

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

function buildStockMovement(input: LocalStockMovementInput, ctx: LocalWriteContext) {
  const q = input.quantityThousandths;
  if (!Number.isInteger(q) || !Number.isInteger(input.unitCostCents)) throw new Error("Quantidade ou custo inválido.");
  if (mustBePositive.includes(input.type) && q <= 0) throw new Error(`${stockMovementTypeLabel(input.type)}: a quantidade deve ser positiva.`);
  if (mustBeNegative.includes(input.type) && q >= 0) throw new Error(`${stockMovementTypeLabel(input.type)}: a quantidade deve ser negativa (saída).`);
  if (q === 0) throw new Error("A quantidade não pode ser zero.");

  return buildInsertWithOutbox(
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
}

export async function createLocalStockMovement(db: LocalDbExecutor, input: LocalStockMovementInput, ctx: LocalWriteContext) {
  const built = buildStockMovement(input, ctx);
  await runStatements(db, built.statements);
  return { movementId: built.id, outboxEventId: built.event.id };
}

export type LocalStockReservationInput = {
  organizationId: string;
  productId: string;
  quoteId: string;
  quantityThousandths: number;
};

export async function reserveLocalStock(db: LocalDbExecutor, input: LocalStockReservationInput, ctx: LocalWriteContext) {
  if (!Number.isInteger(input.quantityThousandths) || input.quantityThousandths <= 0) throw new Error("Quantidade da reserva inválida.");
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
};

/**
 * Statements da baixa de uma peça na OS: movimento negativo no ledger + evento de sync + baixa da
 * reserva do orçamento. Devolvido em vez de executado para que a conclusão da OS commite tudo NO
 * MESMO lote — OS concluída sem movimento de estoque é peça cobrada do cliente e prateleira mentindo.
 * O quanto já saiu de cada peça é DERIVADO dos movimentos (ver listPendingWorkOrderParts): não há
 * contador materializado para ficar dessincronizado entre dispositivos.
 */
export async function buildWorkOrderStockConsumption(db: LocalDbExecutor, input: ConsumeStockInput, ctx: LocalWriteContext) {
  if (!Number.isInteger(input.quantityThousandths) || input.quantityThousandths <= 0) throw new Error("Quantidade inválida.");
  const [workOrder] = await db.select<{ number: string; quote_id: string | null }>(
    "SELECT number, quote_id FROM work_orders WHERE organization_id = ? AND id = ? AND deleted_at IS NULL",
    [input.organizationId, input.workOrderId],
  );
  if (!workOrder) throw new Error("OS não encontrada.");
  const [product] = await db.select<{ cost_cents: number }>("SELECT cost_cents FROM products WHERE organization_id = ? AND id = ?", [input.organizationId, input.productId]);
  if (!product) throw new Error("Produto não encontrado.");

  const [availability] = await getLocalStockAvailability(db, input.organizationId, input.productId);
  if ((availability?.stock ?? 0) < input.quantityThousandths) throw new Error("Estoque insuficiente.");

  const built = buildStockMovement(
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

  const statements = [...built.statements];
  if (workOrder.quote_id) {
    // sync_status NÃO muda: a baixa da reserva viaja dentro do StockMovementCreated (o servidor
    // aplica a mesma liberação), então marcar a linha como PENDING criaria um badge que nunca fecha.
    const now = (ctx.now ?? new Date()).toISOString();
    statements.push({
      sql: "UPDATE stock_reservations SET active = 0, released_at = ?, version = version + 1, updated_at = ? WHERE organization_id = ? AND quote_id = ? AND product_id = ? AND active = 1",
      params: [now, now, input.organizationId, workOrder.quote_id, input.productId],
    });
  }
  return { statements, movementId: built.id, outboxEventId: built.event.id };
}

// Mirrors app/actions.ts consumePart: blocks when ledger balance < quantity, writes a negative movement.
export async function consumeLocalStockForWorkOrder(db: LocalDbExecutor, input: ConsumeStockInput, ctx: LocalWriteContext) {
  const plan = await buildWorkOrderStockConsumption(db, input, ctx);
  await runStatements(db, plan.statements);
  return { movementId: plan.movementId, outboxEventId: plan.outboxEventId };
}
