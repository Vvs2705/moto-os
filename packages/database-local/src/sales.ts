import { assertPartNatureAuthorization, type PartNature } from "../../domain/src";
import { auditInsert } from "./audit";
import { partSaleItemId } from "../../sync/src/ids";
import type { LocalDbExecutor } from "./bootstrap";
import { getOpenLocalCashSession } from "./cash";
import { buildOutboxEvent, outboxInsert, runStatements, type LocalWriteContext, type SqlStatement, type SqlValue } from "./entity-write";
import { getLocalStockAvailability } from "./stock";

export type PartSaleItemInput = {
  productId: string;
  quantityThousandths: number;
  unitPriceCents: number;
  description?: string;
  /** Natureza da peça vendida (CDC art. 21). NULL = não informado. */
  nature?: PartNature | null;
};

export type LocalPartSaleInput = {
  organizationId: string;
  userId: string;
  items: PartSaleItemInput[];
  /** PIX | DINHEIRO | CARTAO_DEBITO | CARTAO_CREDITO | FIADO */
  paymentMethod: string;
  customerId?: string | null;
  note?: string | null;
  /** Autorização expressa do cliente para peça não original (CDC art. 21/70). */
  partsAuthorization?: string | null;
};

export type LocalPartSaleRow = {
  id: string;
  organization_id: string;
  number: string;
  customer_id: string | null;
  total_cents: number;
  payment_method: string;
  status: string;
  note: string | null;
  user_id: string;
  version: number;
  sync_status: string;
  created_at: string;
};

/** Venda a prazo: gera conta em aberto em vez de pagamento imediato. */
const isCredit = (method: string) => method.toUpperCase() === "FIADO";
/** Só dinheiro vivo entra na gaveta; cartão/PIX caem na conta, não no caixa físico. */
const hitsCashDrawer = (method: string) => method.toUpperCase() === "DINHEIRO";

async function nextSaleNumber(db: LocalDbExecutor, organizationId: string, deviceId: string, now: Date) {
  const prefix = `VND-${now.getUTCFullYear()}-${deviceId.slice(0, 4).toUpperCase()}-`;
  const [row] = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM part_sales WHERE organization_id = ? AND created_by_device_id = ? AND number LIKE ?",
    [organizationId, deviceId, `${prefix}%`],
  );
  return `${prefix}${String((row?.n ?? 0) + 1).padStart(6, "0")}`;
}

/**
 * Venda avulsa de peça no balcão — sem OS.
 * Tudo num único lote atômico: venda + itens + BAIXA DE ESTOQUE (POS_SALE) + conta a receber
 * (+ pagamento e movimento de caixa quando não é fiado) + auditoria + evento de sync.
 * O estoque nunca é editado direto: a baixa é o próprio movimento negativo do ledger.
 */
export async function createLocalPartSale(db: LocalDbExecutor, input: LocalPartSaleInput, ctx: LocalWriteContext) {
  const items = input.items.filter((i) => i.productId);
  if (items.length === 0) throw new Error("Inclua ao menos uma peça na venda.");
  for (const item of items) {
    if (!Number.isInteger(item.quantityThousandths) || item.quantityThousandths <= 0) throw new Error("Quantidade inválida.");
    if (!Number.isInteger(item.unitPriceCents) || item.unitPriceCents < 0) throw new Error("Preço inválido.");
  }
  // Peça não original exige autorização registrada. Antes de qualquer statement do lote.
  assertPartNatureAuthorization(items, input.partsAuthorization);

  // agrega por produto para validar o saldo uma vez só por item
  const needed = new Map<string, number>();
  for (const item of items) needed.set(item.productId, (needed.get(item.productId) ?? 0) + item.quantityThousandths);

  const products = new Map<string, { name: string; cost_cents: number }>();
  for (const [productId, quantity] of needed) {
    const [product] = await db.select<{ name: string; cost_cents: number }>(
      "SELECT name, cost_cents FROM products WHERE organization_id = ? AND id = ? AND deleted_at IS NULL",
      [input.organizationId, productId],
    );
    if (!product) throw new Error("Produto inválido.");
    products.set(productId, product);
    const [availability] = await getLocalStockAvailability(db, input.organizationId, productId);
    if ((availability?.stock ?? 0) < quantity) {
      throw new Error(`Estoque insuficiente de ${product.name}: saldo ${(availability?.stock ?? 0) / 1000}, venda ${quantity / 1000}.`);
    }
  }

  const now = ctx.now ?? new Date();
  const nowIso = now.toISOString();
  const saleId = globalThis.crypto.randomUUID();
  const number = await nextSaleNumber(db, input.organizationId, ctx.deviceId, now);
  const totalCents = items.reduce((sum, i) => sum + Math.round((i.quantityThousandths * i.unitPriceCents) / 1000), 0);
  const accountId = globalThis.crypto.randomUUID();
  const paymentId = isCredit(input.paymentMethod) ? null : globalThis.crypto.randomUUID();
  const session = hitsCashDrawer(input.paymentMethod) ? await getOpenLocalCashSession(db, input.organizationId) : null;
  const cashMovementId = session ? globalThis.crypto.randomUUID() : null;

  const entityCols = "version, sync_status, device_id, created_by_device_id, created_at, updated_at";
  const entityVals = "1, 'PENDING', ?, ?, ?, ?";
  const entityParams = [ctx.deviceId, ctx.deviceId, nowIso, nowIso];

  const movements = items.map((item) => ({ id: globalThis.crypto.randomUUID(), item }));

  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO part_sales (id, organization_id, number, customer_id, total_cents, payment_method, status, note, user_id, parts_authorization, ${entityCols})
            VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ${entityVals})`,
      params: [saleId, input.organizationId, number, input.customerId ?? null, totalCents, input.paymentMethod, input.note ?? null, input.userId, input.partsAuthorization ?? null, ...entityParams],
    },
    ...items.map((item, index) => ({
      sql: `INSERT INTO part_sale_items (id, organization_id, part_sale_id, product_id, description, quantity_thousandths, unit_price_cents, unit_cost_cents, nature, ${entityCols})
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${entityVals})`,
      params: [partSaleItemId(saleId, index), input.organizationId, saleId, item.productId, item.description ?? products.get(item.productId)!.name,
        item.quantityThousandths, item.unitPriceCents, products.get(item.productId)!.cost_cents, item.nature ?? null, ...entityParams] as SqlValue[],
    })),
    // BAIXA AUTOMÁTICA — movimento imutável negativo, um por item vendido
    ...movements.map(({ id, item }) => ({
      sql: `INSERT INTO stock_movements (id, organization_id, product_id, work_order_id, type, quantity_thousandths, unit_cost_cents, reference, note, user_id, compensates_movement_id, sync_status, device_id, created_at)
            VALUES (?, ?, ?, NULL, 'POS_SALE', ?, ?, ?, NULL, ?, NULL, 'PENDING', ?, ?)`,
      params: [id, input.organizationId, item.productId, -item.quantityThousandths, products.get(item.productId)!.cost_cents, number, input.userId, ctx.deviceId, nowIso] as SqlValue[],
    })),
    {
      sql: `INSERT INTO financial_accounts (id, organization_id, customer_id, type, description, amount_cents, due_date, paid_at, status, origin_type, origin_id, ${entityCols})
            VALUES (?, ?, ?, 'RECEIVABLE', ?, ?, ?, ?, ?, 'PART_SALE', ?, ${entityVals})`,
      params: [accountId, input.organizationId, input.customerId ?? null, `Venda ${number}`, totalCents, nowIso,
        paymentId ? nowIso : null, paymentId ? "PAID" : "OPEN", saleId, ...entityParams],
    },
  ];

  if (paymentId) {
    statements.push({
      sql: `INSERT INTO payments (id, organization_id, financial_account_id, amount_cents, method, reverses_payment_id, user_id, note, sync_status, device_id, created_at)
            VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, 'PENDING', ?, ?)`,
      params: [paymentId, input.organizationId, accountId, totalCents, input.paymentMethod, input.userId, ctx.deviceId, nowIso],
    });
  }
  if (session && cashMovementId) {
    statements.push({
      sql: `INSERT INTO cash_movements (id, organization_id, cash_session_id, type, description, amount_cents, user_id, corrects_movement_id, sync_status, device_id, created_at)
            VALUES (?, ?, ?, 'SALE', ?, ?, ?, NULL, 'PENDING', ?, ?)`,
      params: [cashMovementId, input.organizationId, session.id, `Venda ${number}`, totalCents, input.userId, ctx.deviceId, nowIso],
    });
  }

  statements.push(auditInsert(
    { organizationId: input.organizationId, userId: input.userId, action: "part_sale.create", entity: "PartSale", entityId: saleId, after: { number, totalCents, paymentMethod: input.paymentMethod } },
    { deviceId: ctx.deviceId, now: nowIso },
  ));

  const event = buildOutboxEvent(
    {
      organizationId: input.organizationId, entityType: "PartSale", entityId: saleId, eventType: "PartSaleCreated", operation: "CREATE",
      payload: {
        id: saleId, number, customerId: input.customerId ?? null, totalCents, paymentMethod: input.paymentMethod, note: input.note ?? null, userId: input.userId,
        partsAuthorization: input.partsAuthorization ?? null,
        items: items.map((i, index) => ({ ...i, movementId: movements[index].id, unitCostCents: products.get(i.productId)!.cost_cents })),
        receivable: { id: accountId, amountCents: totalCents, paid: Boolean(paymentId) },
        paymentId, cashMovementId, cashSessionId: session?.id ?? null,
      },
    },
    { ...ctx, now },
  );
  statements.push(outboxInsert(event));

  await runStatements(db, statements);
  return { saleId, number, totalCents, accountId, paymentId, outboxEventId: event.id };
}

export function listLocalPartSales(db: LocalDbExecutor, organizationId: string, limit = 100) {
  return db.select<LocalPartSaleRow>(
    "SELECT * FROM part_sales WHERE organization_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT ?",
    [organizationId, limit],
  );
}

export function listLocalPartSaleItems(db: LocalDbExecutor, organizationId: string, saleId: string) {
  return db.select<{ id: string; product_id: string; description: string; quantity_thousandths: number; unit_price_cents: number }>(
    "SELECT id, product_id, description, quantity_thousandths, unit_price_cents FROM part_sale_items WHERE organization_id = ? AND part_sale_id = ? ORDER BY rowid",
    [organizationId, saleId],
  );
}
