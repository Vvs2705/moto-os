import { canTransitionWorkOrder, reopenableWorkOrderStatuses, statusLabel, type WorkOrderStatusValue } from "../../domain/src";
import { partSaleItemId, quoteItemId, workOrderItemId } from "../../sync/src/ids";
import type { LocalDbExecutor } from "./bootstrap";
import { runStatements, type SqlStatement, type SqlValue } from "./entity-write";
import { anonymizeCustomerStatements } from "./customers";
import { workOrderCancellationStatements } from "./work-orders";
import { REVERSED_ACCOUNT_STATUS_SQL } from "./finance";

export type RemoteChange = {
  sequence: number;
  id: string;
  deviceId: string;
  eventType: string;
  entityType: string;
  entityId: string;
  operation: string;
  payload: unknown;
  createdAt: string;
};

type Ctx = { organizationId: string; change: RemoteChange; now: string };
type P = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- payload validated by the server before reaching /pull

function entityRow(table: string, id: string, columns: Record<string, SqlValue>, ctx: Ctx): SqlStatement {
  const row: Record<string, SqlValue> = {
    id, organization_id: ctx.organizationId, ...columns,
    version: 1, sync_status: "SYNCED", synced_at: ctx.now, device_id: ctx.change.deviceId, created_by_device_id: ctx.change.deviceId, created_at: ctx.change.createdAt, updated_at: ctx.change.createdAt,
  };
  const cols = Object.keys(row);
  return { sql: `INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, params: cols.map((c) => row[c]) };
}

function eventRow(table: string, id: string, columns: Record<string, SqlValue>, ctx: Ctx): SqlStatement {
  const row: Record<string, SqlValue> = { id, organization_id: ctx.organizationId, ...columns, sync_status: "SYNCED", synced_at: ctx.now, device_id: ctx.change.deviceId, created_at: ctx.change.createdAt };
  const cols = Object.keys(row);
  return { sql: `INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, params: cols.map((c) => row[c]) };
}

function touched(table: string, id: string, ctx: Ctx, set: Record<string, SqlValue>): SqlStatement {
  const assignments = Object.keys(set).map((k) => `${k} = ?`).join(", ");
  return { sql: `UPDATE ${table} SET ${assignments}, version = version + 1, sync_status = 'SYNCED', synced_at = ?, updated_at = ? WHERE id = ? AND organization_id = ?`, params: [...Object.values(set), ctx.now, ctx.change.createdAt, id, ctx.organizationId] };
}

type Outcome = { statements: SqlStatement[] } | { conflict: { reason: string; localState: unknown } };

// Remote optimistic patch: applies only when the local row is exactly at baseVersion; otherwise explicit conflict.
async function applyRemotePatch(db: LocalDbExecutor, table: string, columns: Record<string, SqlValue>, p: P, ctx: Ctx): Promise<Outcome> {
  const [row] = await db.select<{ version: number }>(`SELECT version FROM ${table} WHERE id = ? AND organization_id = ?`, [ctx.change.entityId, ctx.organizationId]);
  if (!row) return { conflict: { reason: "Registro não existe localmente", localState: null } };
  if (row.version !== p.baseVersion) return { conflict: { reason: `Versão local ${row.version} difere da base remota ${p.baseVersion}`, localState: row } };
  const keys = Object.keys(columns);
  return { statements: [{
    sql: `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(", ")}, version = ?, sync_status = 'SYNCED', synced_at = ?, updated_at = ? WHERE id = ? AND organization_id = ? AND version = ?`,
    params: [...keys.map((k) => columns[k]), p.resultVersion, ctx.now, ctx.change.createdAt, ctx.change.entityId, ctx.organizationId, p.baseVersion],
  }] };
}

const customerPatchColumns = (patch: P): Record<string, SqlValue> => {
  const columns: Record<string, SqlValue> = {};
  if (patch.name !== undefined) columns.name = patch.name;
  for (const key of ["document", "phone", "whatsapp", "email", "address", "city", "notes"]) if (patch[key] !== undefined) columns[key] = patch[key] ?? null;
  if (patch.marketingConsent !== undefined) columns.marketing_consent = patch.marketingConsent ? 1 : 0;
  return columns;
};

const vehiclePatchColumns = (patch: P): Record<string, SqlValue> => {
  const columns: Record<string, SqlValue> = {};
  for (const [key, col] of [["brand", "brand"], ["model", "model"], ["plate", "plate"], ["chassis", "chassis"], ["modelYear", "model_year"], ["color", "color"], ["currentKm", "current_km"], ["notes", "notes"]] as const) {
    if (patch[key] !== undefined) columns[col] = patch[key] ?? null;
  }
  return columns;
};

const productPatchColumns = (patch: P): Record<string, SqlValue> => {
  const columns: Record<string, SqlValue> = {};
  for (const [key, col] of [["name", "name"], ["barcode", "barcode"], ["oemCode", "oem_code"], ["category", "category"], ["brand", "brand"], ["unit", "unit"], ["location", "location"], ["costCents", "cost_cents"], ["priceCents", "price_cents"], ["minStockThousandths", "min_stock_thousandths"]] as const) {
    if (patch[key] !== undefined) columns[col] = patch[key] ?? null;
  }
  if (patch.active !== undefined) columns.active = patch.active ? 1 : 0;
  if (patch.defaultNature !== undefined) columns.default_nature = patch.defaultNature;
  return columns;
};

// Mirrors lib/sync/apply-event.ts for SQLite. Creates are INSERT OR IGNORE (idempotent); state transitions check the
// local state first and raise an explicit conflict instead of overwriting (never last-write-wins on critical entities).
const handlers: Record<string, (db: LocalDbExecutor, p: P, ctx: Ctx) => Promise<Outcome>> = {
  async CustomerCreated(_db, p, ctx) {
    return { statements: [entityRow("customers", p.id, { name: p.name, document: p.document ?? null, phone: p.phone ?? null, whatsapp: p.whatsapp ?? null, email: p.email ?? null, address: p.address ?? null, city: p.city ?? null, notes: p.notes ?? null, marketing_consent: p.marketingConsent ? 1 : 0 }, ctx)] };
  },
  async CustomerUpdated(db, p, ctx) {
    return applyRemotePatch(db, "customers", customerPatchColumns(p.patch ?? {}), p, ctx);
  },
  async CustomerAnonymized(_db, _p, ctx) {
    return { statements: anonymizeCustomerStatements(ctx.organizationId, ctx.change.entityId, ctx.change.createdAt, { status: "SYNCED", syncedAt: ctx.now }) };
  },
  async VehicleUpdated(db, p, ctx) {
    return applyRemotePatch(db, "vehicles", vehiclePatchColumns(p.patch ?? {}), p, ctx);
  },
  async ProductUpdated(db, p, ctx) {
    return applyRemotePatch(db, "products", productPatchColumns(p.patch ?? {}), p, ctx);
  },
  async VehicleCreated(_db, p, ctx) {
    return { statements: [entityRow("vehicles", p.id, { customer_id: p.customerId, brand: p.brand, model: p.model, plate: p.plate ?? null, chassis: p.chassis ?? null, model_year: p.modelYear ?? null, color: p.color ?? null, displacement_cc: p.displacementCc ?? null, current_km: p.currentKm ?? 0, notes: p.notes ?? null }, ctx)] };
  },
  async ProductCreated(_db, p, ctx) {
    return { statements: [entityRow("products", p.id, { sku: p.sku, barcode: p.barcode ?? null, oem_code: p.oemCode ?? null, name: p.name, category: p.category ?? null, brand: p.brand ?? null, unit: p.unit ?? "UN", location: p.location ?? null, cost_cents: p.costCents, price_cents: p.priceCents, min_stock_thousandths: p.minStockThousandths ?? 0, active: 1, default_nature: p.defaultNature ?? "NOVA_ORIGINAL" }, ctx)] };
  },
  async WorkOrderCreated(_db, p, ctx) {
    return { statements: [
      entityRow("work_orders", p.id, { customer_id: p.customerId, vehicle_id: p.vehicleId, quote_id: p.quoteId ?? null, number: p.number, status: p.status, entry_km: p.entryKm, complaint: p.complaint ?? null, entry_at: ctx.change.createdAt, expected_at: p.expectedAt ?? null, total_cents: 0, parts_authorization: p.partsAuthorization ?? null }, ctx),
      eventRow("work_order_status_history", p.historyId, { work_order_id: p.id, from_status: null, to_status: p.status, user_id: p.userId, note: null }, ctx),
    ] };
  },
  async WorkOrderStatusChanged(db, p, ctx) {
    const [wo] = await db.select<{ status: string; version: number; quote_id: string | null }>("SELECT status, version, quote_id FROM work_orders WHERE id = ? AND organization_id = ?", [ctx.change.entityId, ctx.organizationId]);
    if (!wo) return { conflict: { reason: "OS não existe localmente", localState: null } };
    if (wo.status !== p.from || !canTransitionWorkOrder(p.from, p.to)) return { conflict: { reason: `OS no computador está ${statusLabel(wo.status)}; a outra alteração esperava ${statusLabel(p.from)} → ${statusLabel(p.to)}`, localState: wo } };
    return { statements: [
      touched("work_orders", ctx.change.entityId, ctx, { status: p.to, completed_at: p.to === "COMPLETED" ? ctx.change.createdAt : null, delivered_at: p.to === "DELIVERED" ? ctx.change.createdAt : null }),
      eventRow("work_order_status_history", p.historyId, { work_order_id: ctx.change.entityId, from_status: p.from, to_status: p.to, user_id: p.userId, note: p.note ?? null }, ctx),
      // mesmo efeito do servidor: OS cancelada solta as reservas e cancela o recebível em aberto
      ...(p.to === "CANCELED" ? workOrderCancellationStatements(ctx.organizationId, ctx.change.entityId, wo.quote_id, ctx.change.createdAt) : []),
    ] };
  },
  async WorkOrderReopened(db, p, ctx) {
    const [wo] = await db.select<{ status: string }>("SELECT status FROM work_orders WHERE id = ? AND organization_id = ?", [ctx.change.entityId, ctx.organizationId]);
    if (!wo) return { conflict: { reason: "OS não existe localmente", localState: null } };
    if (wo.status !== p.from || !reopenableWorkOrderStatuses.includes(p.from as WorkOrderStatusValue)) {
      return { conflict: { reason: `OS no computador está ${statusLabel(wo.status)}; a reabertura feita em outro lugar partia de ${statusLabel(p.from)}`, localState: wo } };
    }
    return { statements: [
      touched("work_orders", ctx.change.entityId, ctx, { status: "IN_PROGRESS", completed_at: null, delivered_at: null }),
      eventRow("work_order_status_history", p.historyId, { work_order_id: ctx.change.entityId, from_status: p.from, to_status: "IN_PROGRESS", user_id: p.userId, note: `Reabertura: ${p.reason}` }, ctx),
    ] };
  },
  // Sem este espelho a observação do mecânico e o responsável escritos na bancada A nunca chegavam na B
  // (viravam linha em sync_conflicts) — e o comprovante da B saía sem o nome do mecânico.
  async WorkOrderNotesUpdated(db, p, ctx) {
    const columns: Record<string, SqlValue> = {};
    for (const [key, col] of [["mechanicNotes", "mechanic_notes"], ["mechanicUserId", "mechanic_user_id"], ["mechanicName", "mechanic_name"]] as const) {
      if (p[key] !== undefined) columns[col] = p[key] ?? null;
    }
    if (Object.keys(columns).length === 0) return { statements: [] };
    if (!p.previous) return applyRemotePatch(db, "work_orders", columns, p, ctx); // dispositivo antigo
    // Mesma regra do servidor: conflito só se a observação AQUI não é mais a de onde a outra bancada partiu.
    // Versão da OS diferente (uma troca de status chegou antes) não impede — o texto é o que importa.
    const [wo] = await db.select<{ mechanic_notes: string | null; mechanic_name: string | null }>("SELECT mechanic_notes, mechanic_name FROM work_orders WHERE id = ? AND organization_id = ?", [ctx.change.entityId, ctx.organizationId]);
    if (!wo) return { conflict: { reason: "OS não existe localmente", localState: null } };
    const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
    const alreadyThere = same(wo.mechanic_notes, p.mechanicNotes) && same(wo.mechanic_name, p.mechanicName);
    const unchangedHere = same(wo.mechanic_notes, p.previous.mechanicNotes) && same(wo.mechanic_name, p.previous.mechanicName);
    if (!alreadyThere && !unchangedHere) return { conflict: { reason: "A observação desta OS foi alterada neste computador e em outro ao mesmo tempo", localState: wo } };
    return { statements: [touched("work_orders", ctx.change.entityId, ctx, columns)] };
  },
  async ChecklistCompleted(_db, p, ctx) {
    return { statements: [eventRow("checklist_entries", p.id, { work_order_id: p.workOrderId, user_id: p.userId, template_name: p.templateName ?? "Entrada padrão", payload: JSON.stringify(p.payload ?? {}), signed_name: p.signedName ?? null }, ctx)] };
  },
  async QuoteCreated(db, p, ctx) {
    const statements: SqlStatement[] = [entityRow("quotes", p.id, { customer_id: p.customerId, vehicle_id: p.vehicleId, number: p.number, status: "DRAFT", current_version: 1, valid_until: p.validUntil ?? null, notes: p.notes ?? null, total_cents: p.totalCents ?? 0, discount_cents: 0 }, ctx)];
    for (const [index, item] of ((p.items ?? []) as P[]).entries()) {
      let unitCost = 0;
      if (item.productId) {
        const [product] = await db.select<{ cost_cents: number }>("SELECT cost_cents FROM products WHERE id = ? AND organization_id = ?", [item.productId, ctx.organizationId]);
        unitCost = product?.cost_cents ?? 0;
      }
      statements.push(entityRow("quote_items", quoteItemId(p.id, 1, index), { quote_id: p.id, quote_version: 1, type: item.type, description: item.description, product_id: item.productId ?? null, quantity_thousandths: item.quantityThousandths, unit_price_cents: item.unitPriceCents, unit_cost_cents: unitCost, discount_cents: item.discountCents ?? 0, nature: item.nature ?? null }, ctx));
    }
    return { statements };
  },
  async QuoteVersionCreated(db, p, ctx) {
    const [quote] = await db.select<{ status: string; current_version: number; version: number }>("SELECT status, current_version, version FROM quotes WHERE id = ? AND organization_id = ?", [ctx.change.entityId, ctx.organizationId]);
    if (!quote) return { conflict: { reason: "Orçamento não existe localmente", localState: null } };
    if (quote.status !== "DRAFT" && quote.status !== "SENT") return { conflict: { reason: `Orçamento no computador já está ${statusLabel(quote.status, "quote")}`, localState: quote } };
    if (p.quoteVersion !== quote.current_version + 1 || quote.version !== p.baseVersion) return { conflict: { reason: `Versão local ${quote.current_version}/${quote.version} difere da base remota ${p.quoteVersion - 1}/${p.baseVersion}`, localState: quote } };
    const statements: SqlStatement[] = [
      { sql: "UPDATE quotes SET current_version = ?, total_cents = ?, version = ?, sync_status = 'SYNCED', synced_at = ?, updated_at = ? WHERE id = ? AND organization_id = ?",
        params: [p.quoteVersion, p.totalCents ?? 0, p.resultVersion, ctx.now, ctx.change.createdAt, ctx.change.entityId, ctx.organizationId] },
    ];
    for (const [index, item] of ((p.items ?? []) as P[]).entries()) {
      let unitCost = 0;
      if (item.productId) {
        const [product] = await db.select<{ cost_cents: number }>("SELECT cost_cents FROM products WHERE id = ? AND organization_id = ?", [item.productId, ctx.organizationId]);
        unitCost = product?.cost_cents ?? 0;
      }
      statements.push(entityRow("quote_items", quoteItemId(ctx.change.entityId, p.quoteVersion, index), { quote_id: ctx.change.entityId, quote_version: p.quoteVersion, type: item.type, description: item.description, product_id: item.productId ?? null, quantity_thousandths: item.quantityThousandths, unit_price_cents: item.unitPriceCents, unit_cost_cents: unitCost, discount_cents: item.discountCents ?? 0, nature: item.nature ?? null }, ctx));
    }
    return { statements };
  },
  async QuoteApproved(db, p, ctx) {
    const [quote] = await db.select<{ status: string; customer_id: string; vehicle_id: string; total_cents: number; current_version: number }>("SELECT status, customer_id, vehicle_id, total_cents, current_version FROM quotes WHERE id = ? AND organization_id = ?", [ctx.change.entityId, ctx.organizationId]);
    if (!quote) return { conflict: { reason: "Orçamento não existe localmente", localState: null } };
    if (quote.status !== "DRAFT" && quote.status !== "SENT") return { conflict: { reason: `Orçamento no computador já está ${statusLabel(quote.status, "quote")}`, localState: quote } };
    const items = await db.select<{ id: string; type: string; description: string; product_id: string | null; quantity_thousandths: number; unit_price_cents: number; unit_cost_cents: number; nature: string | null }>(
      "SELECT id, type, description, product_id, quantity_thousandths, unit_price_cents, unit_cost_cents, nature FROM quote_items WHERE quote_id = ? AND quote_version = ? AND organization_id = ?", [ctx.change.entityId, p.approvedVersion, ctx.organizationId]);
    const wo = p.workOrder as P;
    return { statements: [
      touched("quotes", ctx.change.entityId, ctx, { status: "APPROVED", approved_version: p.approvedVersion, approved_at: p.approvedAt, approval_channel: p.channel, approved_by_user_id: p.userId }),
      entityRow("work_orders", wo.id, { customer_id: quote.customer_id, vehicle_id: quote.vehicle_id, quote_id: ctx.change.entityId, number: wo.number, status: "APPROVED", entry_km: wo.entryKm, complaint: null, entry_at: p.approvedAt, expected_at: null, total_cents: quote.total_cents, parts_authorization: p.partsAuthorization ?? null }, ctx),
      ...items.map((i) => entityRow("work_order_items", workOrderItemId(wo.id, i.id), { work_order_id: wo.id, type: i.type, description: i.description, product_id: i.product_id, quantity_thousandths: i.quantity_thousandths, unit_price_cents: i.unit_price_cents, unit_cost_cents: i.unit_cost_cents, nature: i.nature ?? null }, ctx)),
      eventRow("work_order_status_history", wo.historyId, { work_order_id: wo.id, from_status: null, to_status: "APPROVED", user_id: p.userId, note: "OS criada a partir de orçamento aprovado" }, ctx),
      ...((p.reservations ?? []) as P[]).map((r) => entityRow("stock_reservations", r.id, { product_id: r.productId, quote_id: ctx.change.entityId, quantity_thousandths: r.quantityThousandths, active: 1, released_at: null }, ctx)),
      entityRow("financial_accounts", p.receivable.id, { customer_id: quote.customer_id, type: "RECEIVABLE", description: `OS ${wo.number}`, amount_cents: p.receivable.amountCents, due_date: p.approvedAt, status: "OPEN", origin_type: "WORK_ORDER", origin_id: wo.id }, ctx),
    ] };
  },
  async PartSaleCreated(_db, p, ctx) {
    const statements: SqlStatement[] = [
      entityRow("part_sales", p.id, { number: p.number, customer_id: p.customerId ?? null, total_cents: p.totalCents, payment_method: p.paymentMethod, status: "COMPLETED", note: p.note ?? null, user_id: p.userId, parts_authorization: p.partsAuthorization ?? null }, ctx),
    ];
    for (const [index, item] of ((p.items ?? []) as P[]).entries()) {
      statements.push(entityRow("part_sale_items", partSaleItemId(p.id, index), { part_sale_id: p.id, product_id: item.productId, description: item.description ?? "", quantity_thousandths: item.quantityThousandths, unit_price_cents: item.unitPriceCents, unit_cost_cents: item.unitCostCents ?? 0, nature: item.nature ?? null }, ctx));
      statements.push(eventRow("stock_movements", item.movementId, { product_id: item.productId, work_order_id: null, type: "POS_SALE", quantity_thousandths: -item.quantityThousandths, unit_cost_cents: item.unitCostCents ?? 0, reference: p.number, note: null, user_id: p.userId, compensates_movement_id: null }, ctx));
    }
    statements.push(entityRow("financial_accounts", p.receivable.id, { customer_id: p.customerId ?? null, type: "RECEIVABLE", description: `Venda ${p.number}`, amount_cents: p.receivable.amountCents, due_date: ctx.change.createdAt, paid_at: p.receivable.paid ? ctx.change.createdAt : null, status: p.receivable.paid ? "PAID" : "OPEN", origin_type: "PART_SALE", origin_id: p.id }, ctx));
    if (p.paymentId) {
      statements.push(eventRow("payments", p.paymentId, { financial_account_id: p.receivable.id, amount_cents: p.receivable.amountCents, method: p.paymentMethod, reverses_payment_id: null, user_id: p.userId, note: null }, ctx));
    }
    if (p.cashMovementId && p.cashSessionId) {
      statements.push(eventRow("cash_movements", p.cashMovementId, { cash_session_id: p.cashSessionId, type: "SALE", description: `Venda ${p.number}`, amount_cents: p.receivable.amountCents, user_id: p.userId, corrects_movement_id: null }, ctx));
    }
    return { statements };
  },
  async StockMovementCreated(db, p, ctx) {
    const statements: SqlStatement[] = [eventRow("stock_movements", p.id, { product_id: p.productId, work_order_id: p.workOrderId ?? null, type: p.type, quantity_thousandths: p.quantityThousandths, unit_cost_cents: p.unitCostCents ?? 0, reference: p.reference ?? null, note: p.note ?? null, user_id: p.userId, compensates_movement_id: p.compensatesMovementId ?? null }, ctx)];
    if (p.type === "WORK_ORDER_CONSUMPTION" && p.workOrderId) {
      const [wo] = await db.select<{ quote_id: string | null }>("SELECT quote_id FROM work_orders WHERE id = ? AND organization_id = ?", [p.workOrderId, ctx.organizationId]);
      if (wo?.quote_id) statements.push({ sql: "UPDATE stock_reservations SET active = 0, released_at = ?, version = version + 1, sync_status = 'SYNCED', synced_at = ?, updated_at = ? WHERE organization_id = ? AND quote_id = ? AND product_id = ? AND active = 1", params: [ctx.change.createdAt, ctx.now, ctx.change.createdAt, ctx.organizationId, wo.quote_id, p.productId] });
    }
    return { statements };
  },
  async StockReserved(_db, p, ctx) {
    return { statements: [entityRow("stock_reservations", p.id, { product_id: p.productId, quote_id: p.quoteId, quantity_thousandths: p.quantityThousandths, active: 1, released_at: null }, ctx)] };
  },
  async FinancialAccountCreated(_db, p, ctx) {
    return { statements: [entityRow("financial_accounts", p.id, { customer_id: p.customerId ?? null, type: p.type, description: p.description, amount_cents: p.amountCents, due_date: p.dueDate, status: "OPEN", origin_type: p.originType ?? null, origin_id: p.originId ?? null, category: p.category ?? null }, ctx)] };
  },
  async PaymentReceived(db, p, ctx) {
    const [account] = await db.select<{ status: string }>("SELECT status FROM financial_accounts WHERE id = ? AND organization_id = ?", [p.accountId, ctx.organizationId]);
    if (!account) return { conflict: { reason: "Conta não existe localmente", localState: null } };
    if (account.status !== "OPEN") return { conflict: { reason: `Conta no computador com situação ${statusLabel(account.status)}`, localState: account } };
    return { statements: [
      eventRow("payments", p.id, { financial_account_id: p.accountId, amount_cents: p.amountCents, method: p.method, reverses_payment_id: null, user_id: p.userId, note: p.note ?? null }, ctx),
      touched("financial_accounts", p.accountId, ctx, { status: "PAID", paid_at: p.receivedAt }),
    ] };
  },
  async PaymentReversed(_db, p, ctx) {
    return { statements: [
      eventRow("payments", p.id, { financial_account_id: p.accountId, amount_cents: p.amountCents, method: "ESTORNO", reverses_payment_id: p.paymentId, user_id: p.userId, note: p.note ?? null }, ctx),
      touched("financial_accounts", p.accountId, ctx, { paid_at: null }),
      { sql: `UPDATE financial_accounts SET status = ${REVERSED_ACCOUNT_STATUS_SQL} WHERE id = ? AND organization_id = ?`, params: [p.accountId, ctx.organizationId] },
    ] };
  },
  async CashOpened(_db, p, ctx) {
    return { statements: [entityRow("cash_sessions", p.id, { opened_by_user_id: p.userId, opening_amount_cents: p.openingAmountCents, opened_at: p.openedAt }, ctx)] };
  },
  async CashMovementCreated(_db, p, ctx) {
    return { statements: [eventRow("cash_movements", p.id, { cash_session_id: p.cashSessionId, type: p.type, description: p.description, amount_cents: p.amountCents, user_id: p.userId, corrects_movement_id: p.correctsMovementId ?? null }, ctx)] };
  },
  async CashClosed(_db, p, ctx) {
    return { statements: [touched("cash_sessions", ctx.change.entityId, ctx, { closed_at: p.closedAt, closed_by_user_id: p.userId, closing_counted_cents: p.closingCountedCents })] };
  },
  async FileQueued(_db, p, ctx) {
    return { statements: [entityRow("media", p.id, { entity_type: p.entityType, entity_id: p.entityId, category: p.category, local_path: p.localPath, remote_url: null, mime_type: p.mimeType, original_name: p.originalName, size_bytes: p.sizeBytes, visible_to_customer: p.visibleToCustomer ? 1 : 0, uploaded_by_user_id: p.userId, upload_status: "PENDING" }, ctx)] };
  },
};

/** Eventos que o pull sabe aplicar. Cruzado com os handlers do servidor em lib/sync/apply-event.test.ts. */
export const supportedRemoteEventTypes = Object.keys(handlers);

export type ApplyRemoteResult = { applied: number; skipped: number; conflicts: number; unsupported: number };

export async function applyRemoteChanges(db: LocalDbExecutor, organizationId: string, changes: RemoteChange[]): Promise<ApplyRemoteResult> {
  const result: ApplyRemoteResult = { applied: 0, skipped: 0, conflicts: 0, unsupported: 0 };
  const now = new Date().toISOString();
  for (const change of changes) {
    const [seen] = await db.select<{ event_id: string }>("SELECT event_id FROM sync_inbox WHERE event_id = ?", [change.id]);
    if (seen) { result.skipped += 1; continue; }
    const handler = handlers[change.eventType];
    const ctx: Ctx = { organizationId, change, now };
    // rows carry device_id FKs, so the remote device must exist locally (details arrive only via the server)
    await db.execute("INSERT OR IGNORE INTO devices (id, organization_id, name, platform, app_version, last_seen_at, created_at) VALUES (?, ?, 'Dispositivo remoto', 'unknown', 'unknown', ?, ?)", [change.deviceId, organizationId, now, now]);
    const inbox: SqlStatement = { sql: "INSERT INTO sync_inbox (event_id, sequence, device_id, event_type, applied_at) VALUES (?, ?, ?, ?, ?)", params: [change.id, change.sequence, change.deviceId, change.eventType, now] };

    if (!handler) {
      result.unsupported += 1;
      await runStatements(db, [conflictInsert(ctx, "Tipo de evento não suportado nesta versão", null), inbox]);
      continue;
    }
    const outcome = await handler(db, (change.payload ?? {}) as P, ctx);
    if ("conflict" in outcome) {
      result.conflicts += 1;
      await runStatements(db, [conflictInsert(ctx, outcome.conflict.reason, outcome.conflict.localState), inbox]);
      continue;
    }
    await runStatements(db, [...outcome.statements, inbox]);
    result.applied += 1;
  }
  return result;
}

function conflictInsert(ctx: Ctx, reason: string, localState: unknown): SqlStatement {
  return {
    sql: "INSERT INTO sync_conflicts (id, organization_id, event_id, device_id, event_type, entity_type, entity_id, reason, remote_payload, local_state, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)",
    params: [globalThis.crypto.randomUUID(), ctx.organizationId, ctx.change.id, ctx.change.deviceId, ctx.change.eventType, ctx.change.entityType, ctx.change.entityId, reason, JSON.stringify(ctx.change.payload ?? null), JSON.stringify(localState ?? null), ctx.now],
  };
}

export function listLocalSyncConflicts(db: LocalDbExecutor, organizationId: string) {
  return db.select<{ id: string; event_id: string; device_id: string; event_type: string; entity_type: string; entity_id: string; reason: string; remote_payload: string; local_state: string; status: string; created_at: string }>(
    "SELECT * FROM sync_conflicts WHERE organization_id = ? AND status = 'OPEN' ORDER BY created_at", [organizationId]);
}

export async function resolveLocalSyncConflict(db: LocalDbExecutor, organizationId: string, conflictId: string, resolution: "KEEP_LOCAL" | "ACKNOWLEDGED", note: string | null) {
  await db.execute("UPDATE sync_conflicts SET status = ?, resolution_note = ?, resolved_at = ? WHERE organization_id = ? AND id = ? AND status = 'OPEN'", [resolution, note, new Date().toISOString(), organizationId, conflictId]);
}

export type SyncPullTransport = { pull(cursor: number): Promise<{ changes: RemoteChange[]; next_cursor: number; has_more: boolean }> };

// Cursor is persisted only after every change of the batch is applied (or explicitly recorded as conflict/unsupported).
export async function pullRemoteChanges(db: LocalDbExecutor, organizationId: string, transport: SyncPullTransport) {
  const [row] = await db.select<{ value: string }>("SELECT value FROM app_settings WHERE key = 'sync_cursor'");
  let cursor = row ? Number(row.value) : 0;
  const totals: ApplyRemoteResult = { applied: 0, skipped: 0, conflicts: 0, unsupported: 0 };
  for (let i = 0; i < 50; i += 1) {
    const page = await transport.pull(cursor);
    const r = await applyRemoteChanges(db, organizationId, page.changes);
    for (const k of Object.keys(totals) as Array<keyof ApplyRemoteResult>) totals[k] += r[k];
    cursor = page.next_cursor;
    await db.execute("INSERT INTO app_settings (key, value, updated_at) VALUES ('sync_cursor', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [String(cursor), new Date().toISOString()]);
    if (!page.has_more) break;
  }
  return { ...totals, cursor };
}
