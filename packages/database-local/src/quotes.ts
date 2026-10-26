import { guardChanged } from "./transaction";
import type { PartNature } from "../../domain/src";
import { quoteItemId } from "../../sync/src/ids";
import type { LocalDbExecutor } from "./bootstrap";
import { buildOutboxEvent, outboxInsert, runStatements, type LocalWriteContext, type SqlStatement, type SqlValue } from "./entity-write";
import { buildWorkOrderCreateStatements } from "./work-orders";

export const quoteStatuses = ["DRAFT", "SENT", "APPROVED", "REJECTED", "EXPIRED"] as const;
export type QuoteStatusValue = (typeof quoteStatuses)[number];
export const approvableQuoteStatuses: QuoteStatusValue[] = ["DRAFT", "SENT"];

export type LocalQuoteItemInput = {
  type: "SERVICE" | "PART" | "SUPPLY";
  description: string;
  productId?: string | null;
  quantityThousandths: number;
  unitPriceCents: number;
  discountCents?: number;
  /** Natureza da peça (CDC art. 21). Só relevante em item PART; NULL = não informado. */
  nature?: PartNature | null;
};

export type LocalQuoteInput = {
  organizationId: string;
  customerId: string;
  vehicleId: string;
  userId: string;
  items: LocalQuoteItemInput[];
  notes?: string | null;
  validityDays?: number;
};

export type LocalQuoteRow = {
  id: string;
  organization_id: string;
  customer_id: string;
  vehicle_id: string;
  number: string;
  status: QuoteStatusValue;
  current_version: number;
  approved_version: number | null;
  total_cents: number;
  discount_cents: number;
  approved_at: string | null;
  approval_channel: string | null;
  version: number;
  sync_status: string;
};

export type LocalQuoteItemRow = {
  id: string;
  quote_id: string;
  quote_version: number;
  type: string;
  description: string;
  product_id: string | null;
  quantity_thousandths: number;
  unit_price_cents: number;
  unit_cost_cents: number;
  discount_cents: number;
  nature: PartNature | null;
};

// quantity is in thousandths, so the line total must be divided back; Math.round keeps it in integer cents.
export function lineTotalCents(item: { quantityThousandths: number; unitPriceCents: number; discountCents?: number }) {
  return Math.round((item.quantityThousandths * item.unitPriceCents) / 1000) - (item.discountCents ?? 0);
}

async function nextLocalQuoteNumber(db: LocalDbExecutor, organizationId: string, deviceId: string, now: Date) {
  const prefix = `ORC-${now.getUTCFullYear()}-${deviceId.slice(0, 4).toUpperCase()}-`;
  const [row] = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM quotes WHERE organization_id = ? AND created_by_device_id = ? AND number LIKE ?",
    [organizationId, deviceId, `${prefix}%`],
  );
  return `${prefix}${String((row?.n ?? 0) + 1).padStart(6, "0")}`;
}

export async function createLocalQuote(db: LocalDbExecutor, input: LocalQuoteInput, ctx: LocalWriteContext) {
  const items = input.items.filter((i) => i.description.trim());
  if (items.length === 0) throw new Error("Inclua ao menos um item.");
  for (const item of items) {
    if (!Number.isInteger(item.quantityThousandths) || item.quantityThousandths <= 0 || !Number.isInteger(item.unitPriceCents)) {
      throw new Error("Quantidade e preço devem ser inteiros (milésimos/centavos).");
    }
  }

  const [vehicle] = await db.select<{ id: string }>(
    "SELECT id FROM vehicles WHERE organization_id = ? AND id = ? AND customer_id = ? AND deleted_at IS NULL",
    [input.organizationId, input.vehicleId, input.customerId],
  );
  if (!vehicle) throw new Error("Cliente/moto inválido.");

  const productIds = items.map((i) => i.productId).filter((id): id is string => Boolean(id));
  const costs = new Map<string, number>();
  for (const productId of productIds) {
    const [product] = await db.select<{ cost_cents: number }>("SELECT cost_cents FROM products WHERE organization_id = ? AND id = ? AND deleted_at IS NULL", [input.organizationId, productId]);
    if (!product) throw new Error("Produto inválido.");
    costs.set(productId, product.cost_cents);
  }

  const now = ctx.now ?? new Date();
  const nowIso = now.toISOString();
  const quoteId = globalThis.crypto.randomUUID();
  const number = await nextLocalQuoteNumber(db, input.organizationId, ctx.deviceId, now);
  const validUntil = new Date(now.getTime() + (input.validityDays ?? 7) * 86_400_000).toISOString();
  const totalCents = items.reduce((sum, item) => sum + lineTotalCents(item), 0);

  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO quotes (id, organization_id, customer_id, vehicle_id, number, status, current_version, valid_until, notes, total_cents, discount_cents,
              version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'DRAFT', 1, ?, ?, ?, 0, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [quoteId, input.organizationId, input.customerId, input.vehicleId, number, validUntil, input.notes ?? null, totalCents, ctx.deviceId, ctx.deviceId, nowIso, nowIso],
    },
    ...items.map((item, index) => ({
      sql: `INSERT INTO quote_items (id, organization_id, quote_id, quote_version, type, description, product_id, quantity_thousandths, unit_price_cents, unit_cost_cents, discount_cents, nature,
              version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [quoteItemId(quoteId, 1, index), input.organizationId, quoteId, item.type, item.description.trim(), item.productId ?? null, item.quantityThousandths,
        item.unitPriceCents, item.productId ? (costs.get(item.productId) ?? 0) : 0, item.discountCents ?? 0, item.nature ?? null, ctx.deviceId, ctx.deviceId, nowIso, nowIso] as SqlValue[],
    })),
  ];
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "Quote", entityId: quoteId, eventType: "QuoteCreated", operation: "CREATE", payload: { ...input, id: quoteId, number, totalCents, validUntil, items } },
    { ...ctx, now },
  );
  await runStatements(db, [...statements, outboxInsert(event)]);
  return { quoteId, number, totalCents, outboxEventId: event.id };
}

export async function getLocalQuote(db: LocalDbExecutor, organizationId: string, quoteId: string) {
  const [row] = await db.select<LocalQuoteRow>("SELECT * FROM quotes WHERE organization_id = ? AND id = ? AND deleted_at IS NULL", [organizationId, quoteId]);
  return row ?? null;
}

export function listLocalQuotes(db: LocalDbExecutor, organizationId: string) {
  return db.select<LocalQuoteRow>("SELECT * FROM quotes WHERE organization_id = ? AND deleted_at IS NULL ORDER BY created_at DESC", [organizationId]);
}

export function listLocalQuoteItems(db: LocalDbExecutor, organizationId: string, quoteId: string, version: number) {
  return db.select<LocalQuoteItemRow>(
    "SELECT * FROM quote_items WHERE organization_id = ? AND quote_id = ? AND quote_version = ? AND deleted_at IS NULL ORDER BY rowid",
    [organizationId, quoteId, version],
  );
}

export type AddQuoteVersionInput = { organizationId: string; quoteId: string; userId: string; items: LocalQuoteItemInput[] };

// Editing an unapproved quote = creating a NEW version; previous versions stay immutable.
export async function addLocalQuoteVersion(db: LocalDbExecutor, input: AddQuoteVersionInput, ctx: LocalWriteContext) {
  const items = input.items.filter((i) => i.description.trim());
  if (items.length === 0) throw new Error("Inclua ao menos um item.");
  for (const item of items) {
    if (!Number.isInteger(item.quantityThousandths) || item.quantityThousandths <= 0 || !Number.isInteger(item.unitPriceCents)) {
      throw new Error("Quantidade e preço devem ser inteiros (milésimos/centavos).");
    }
  }
  const quote = await getLocalQuote(db, input.organizationId, input.quoteId);
  if (!quote) throw new Error("Orçamento não encontrado.");
  if (!approvableQuoteStatuses.includes(quote.status)) throw new Error("Orçamento aprovado/encerrado não pode receber novas versões.");

  const costs = new Map<string, number>();
  for (const item of items) {
    if (!item.productId) continue;
    const [product] = await db.select<{ cost_cents: number }>("SELECT cost_cents FROM products WHERE organization_id = ? AND id = ? AND deleted_at IS NULL", [input.organizationId, item.productId]);
    if (!product) throw new Error("Produto inválido.");
    costs.set(item.productId, product.cost_cents);
  }

  const now = ctx.now ?? new Date();
  const nowIso = now.toISOString();
  const quoteVersion = quote.current_version + 1;
  const totalCents = items.reduce((sum, item) => sum + lineTotalCents(item), 0);
  const statements: SqlStatement[] = [
    {
      sql: "UPDATE quotes SET current_version = ?, total_cents = ?, version = version + 1, sync_status = 'PENDING', updated_at = ? WHERE id = ? AND organization_id = ? AND version = ?",
      params: [quoteVersion, totalCents, nowIso, quote.id, input.organizationId, quote.version],
    },
    guardChanged(),
    ...items.map((item, index) => ({
      sql: `INSERT INTO quote_items (id, organization_id, quote_id, quote_version, type, description, product_id, quantity_thousandths, unit_price_cents, unit_cost_cents, discount_cents, nature,
              version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [quoteItemId(quote.id, quoteVersion, index), input.organizationId, quote.id, quoteVersion, item.type, item.description.trim(), item.productId ?? null, item.quantityThousandths,
        item.unitPriceCents, item.productId ? (costs.get(item.productId) ?? 0) : 0, item.discountCents ?? 0, item.nature ?? null, ctx.deviceId, ctx.deviceId, nowIso, nowIso] as SqlValue[],
    })),
  ];
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "Quote", entityId: quote.id, eventType: "QuoteVersionCreated", operation: "UPDATE",
      payload: { quoteId: quote.id, quoteVersion, items, totalCents, userId: input.userId, baseVersion: quote.version, resultVersion: quote.version + 1 } },
    { ...ctx, now },
  );
  await runStatements(db, [...statements, outboxInsert(event)]);

  const updated = await getLocalQuote(db, input.organizationId, input.quoteId);
  if (!updated || updated.version !== quote.version + 1) throw new Error("Orçamento mudou durante a edição; recarregue.");
  return { quoteVersion, totalCents, outboxEventId: event.id };
}

export type ApproveQuoteInput = { organizationId: string; quoteId: string; userId: string; channel: string; partsAuthorization?: string | null };

// Mirrors app/actions.ts approveQuote, but as ONE atomic batch: freeze quote, create APPROVED work order with the
// approved version's items, reserve PART stock and open the receivable. Derived ids travel inside QuoteApproved so the
// server can replay the same write idempotently.
export async function approveLocalQuote(db: LocalDbExecutor, input: ApproveQuoteInput, ctx: LocalWriteContext) {
  const quote = await getLocalQuote(db, input.organizationId, input.quoteId);
  if (!quote || !approvableQuoteStatuses.includes(quote.status)) throw new Error("Orçamento não pode ser aprovado.");
  const items = await listLocalQuoteItems(db, input.organizationId, input.quoteId, quote.current_version);
  const [vehicle] = await db.select<{ current_km: number }>("SELECT current_km FROM vehicles WHERE organization_id = ? AND id = ?", [input.organizationId, quote.vehicle_id]);

  const now = ctx.now ?? new Date();
  const nowIso = now.toISOString();
  const writeCtx = { ...ctx, now };
  const workOrder = await buildWorkOrderCreateStatements(
    db,
    {
      organizationId: input.organizationId,
      customerId: quote.customer_id,
      vehicleId: quote.vehicle_id,
      quoteId: quote.id,
      entryKm: vehicle?.current_km ?? 0,
      userId: input.userId,
      status: "APPROVED",
      totalCents: quote.total_cents,
      historyNote: "OS criada a partir de orçamento aprovado",
      partsAuthorization: input.partsAuthorization ?? null,
      // valida a autorização contra as naturezas da versão aprovada e propaga nature p/ os itens da OS
      items: items.map((i) => ({ sourceKey: i.id, type: i.type, description: i.description, productId: i.product_id, quantityThousandths: i.quantity_thousandths, unitPriceCents: i.unit_price_cents, unitCostCents: i.unit_cost_cents, nature: i.nature })),
    },
    writeCtx,
  );

  const reservations = items
    .filter((i) => i.type === "PART" && i.product_id)
    .map((i) => ({ id: globalThis.crypto.randomUUID(), productId: i.product_id as string, quantityThousandths: i.quantity_thousandths }));
  const accountId = globalThis.crypto.randomUUID();

  const statements: SqlStatement[] = [
    {
      sql: `UPDATE quotes SET status = 'APPROVED', approved_version = current_version, approved_at = ?, approval_channel = ?, approved_by_user_id = ?,
              version = version + 1, sync_status = 'PENDING', updated_at = ?
            WHERE id = ? AND organization_id = ? AND version = ?`,
      params: [nowIso, input.channel, input.userId, nowIso, quote.id, input.organizationId, quote.version],
    },
    guardChanged(),
    ...workOrder.statements,
    ...reservations.map((r) => ({
      sql: `INSERT INTO stock_reservations (id, organization_id, product_id, quote_id, quantity_thousandths, active, version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [r.id, input.organizationId, r.productId, quote.id, r.quantityThousandths, ctx.deviceId, ctx.deviceId, nowIso, nowIso] as SqlValue[],
    })),
    {
      sql: `INSERT INTO financial_accounts (id, organization_id, customer_id, type, description, amount_cents, due_date, status, origin_type, origin_id,
              version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, 'RECEIVABLE', ?, ?, ?, 'OPEN', 'WORK_ORDER', ?, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [accountId, input.organizationId, quote.customer_id, `OS ${workOrder.number}`, quote.total_cents, nowIso, workOrder.workOrderId, ctx.deviceId, ctx.deviceId, nowIso, nowIso],
    },
  ];
  const event = buildOutboxEvent(
    {
      organizationId: input.organizationId,
      entityType: "Quote",
      entityId: quote.id,
      eventType: "QuoteApproved",
      operation: "UPDATE",
      payload: {
        approvedVersion: quote.current_version,
        channel: input.channel,
        userId: input.userId,
        approvedAt: nowIso,
        partsAuthorization: input.partsAuthorization ?? null,
        workOrder: { id: workOrder.workOrderId, number: workOrder.number, historyId: workOrder.historyId, entryKm: vehicle?.current_km ?? 0 },
        reservations,
        receivable: { id: accountId, amountCents: quote.total_cents },
      },
    },
    writeCtx,
  );
  await runStatements(db, [...statements, outboxInsert(event)]);

  const updated = await getLocalQuote(db, input.organizationId, input.quoteId);
  if (!updated || updated.version !== quote.version + 1) throw new Error("Este orçamento foi alterado em outro balcão ao mesmo tempo. Recarregue e tente de novo.");
  return { workOrderId: workOrder.workOrderId, workOrderNumber: workOrder.number, reservationIds: reservations.map((r) => r.id), accountId, outboxEventId: event.id };
}
