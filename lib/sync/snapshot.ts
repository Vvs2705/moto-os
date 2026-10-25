import { Prisma } from "@prisma/client";
import { hasPermission, type RoleValue } from "@/packages/domain/src";
import { snapshotTables, type SnapshotPart, type SnapshotTableName, type SnapshotValue, type SyncSnapshot } from "@/packages/sync/src";
import { syncEventPermission, type Tx } from "./apply-event";

/**
 * Monta a carga inicial (contrato em packages/sync/src/snapshot.ts) DENTRO de uma transação
 * REPEATABLE READ: o cursor, os eventos cobertos e as linhas saem da MESMA foto do banco.
 *  - cursor = topo do log já "frio" (mesma marca d'água do /pull: o que tem menos de 5s pode ter
 *    sequence alocada e ainda não visível);
 *  - covered = eventos APPLIED visíveis nesta foto com sequence acima do cursor. Os efeitos deles já
 *    estão nas linhas; o desktop os marca como recebidos para o pull não reaplicar (reaplicar uma
 *    mudança de status, por exemplo, viraria conflito falso).
 * Um evento ainda não commitado não está nas linhas nem em `covered` e chega normalmente pelo pull.
 *
 * As linhas saem em LOTES (keyset por id, SNAPSHOT_BATCH por consulta), pai antes dos filhos, sem
 * nunca ter a oficina inteira na memória: a rota transmite cada lote assim que ele sai do banco.
 * Antes era uma resposta só, montada inteira na memória — oficina grande estourava o limite de
 * resposta (413) e o PC novo caía no pull do log inteiro.
 *
 * RBAC igual ao do pull (filterPullChanges): dinheiro só com a permissão; documento, e-mail e
 * endereço do cliente saem nulos para quem não tem "customers".
 */
const cents = (v: Prisma.Decimal | null | undefined) => (v == null ? null : Math.round(Number(v) * 100));
const thousandths = (v: Prisma.Decimal | null | undefined) => (v == null ? null : Math.round(Number(v) * 1000));
const iso = (v: Date | null | undefined) => (v == null ? null : v.toISOString());
const flag = (v: boolean) => (v ? 1 : 0);

const PULL_WATERMARK_MS = 5_000;
export const SNAPSHOT_BATCH = 1_000;

type Row = Record<string, SnapshotValue>;
type RowsPart = Extract<SnapshotPart, { type: "rows" }>;

function toRows(table: SnapshotTableName, rows: Row[]): RowsPart {
  const def = snapshotTables.find((t) => t.table === table)!;
  return { type: "rows", table, rows: rows.map((row) => def.columns.map((c) => row[c] ?? null)) };
}

/** Percorre uma tabela da oficina em lotes ordenados por id (keyset: estável e sem OFFSET). */
async function* batches<T extends { id: string }>(load: (after: string | undefined) => Promise<T[]>): AsyncGenerator<T[]> {
  let after: string | undefined;
  for (;;) {
    const rows = await load(after);
    if (rows.length === 0) return;
    yield rows;
    if (rows.length < SNAPSHOT_BATCH) return;
    after = rows[rows.length - 1].id;
  }
}
const page = (after: string | undefined) => ({ orderBy: { id: "asc" as const }, take: SNAPSHOT_BATCH, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });

export async function* snapshotParts(tx: Tx, organizationId: string, role: RoleValue, now = new Date()): AsyncGenerator<SnapshotPart> {
  const org = { organizationId };
  const watermark = new Date(now.getTime() - PULL_WATERMARK_MS);
  const top = await tx.syncEvent.findFirst({ where: { ...org, status: "APPLIED", receivedAt: { lt: watermark } }, orderBy: { sequence: "desc" }, select: { sequence: true } });
  const cursor = top?.sequence ?? 0;
  const covered = await tx.syncEvent.findMany({ where: { ...org, status: "APPLIED", sequence: { gt: cursor } }, orderBy: { sequence: "asc" }, select: { eventId: true, sequence: true, deviceId: true, eventType: true } });

  const seesCustomerPii = hasPermission(role, "customers");
  const seesFinance = hasPermission(role, "finance");
  const seesCash = hasPermission(role, "cash");

  // mesmo corte do pull: evento de dinheiro nem aparece (nem o tipo) para quem não tem a permissão
  const visibleCovered = covered.filter((e) => {
    const permission = syncEventPermission({ eventType: e.eventType, payload: null });
    return (permission !== "finance" && permission !== "cash") || hasPermission(role, permission);
  });
  yield { type: "start", cursor, covered: visibleCovered.map((e) => ({ id: e.eventId, sequence: e.sequence, deviceId: e.deviceId, eventType: e.eventType })), generatedAt: now.toISOString() };

  for await (const customers of batches((after) => tx.customer.findMany({ where: org, ...page(after) }))) {
    yield toRows("customers", customers.map((c) => ({
      id: c.id, name: c.name, document: seesCustomerPii ? c.document : null, phone: c.phone, whatsapp: c.whatsapp, email: seesCustomerPii ? c.email : null,
      address: seesCustomerPii ? c.address : null, city: c.city, notes: c.notes, marketing_consent: flag(c.marketingConsent), version: c.syncVersion,
      deleted_at: iso(c.deletedAt), created_at: iso(c.createdAt), updated_at: iso(c.updatedAt),
    })));
  }

  for await (const vehicles of batches((after) => tx.vehicle.findMany({ where: org, ...page(after) }))) {
    yield toRows("vehicles", vehicles.map((v) => ({
      id: v.id, customer_id: v.customerId, plate: v.plate, chassis: v.chassis, renavam: v.renavam, engine_number: v.engineNumber, brand: v.brand, model: v.model,
      model_version: v.version, manufacture_year: v.manufactureYear, model_year: v.modelYear, color: v.color, fuel: v.fuel, displacement_cc: v.displacementCc,
      current_km: v.currentKm, type: v.type, oil_spec: v.oilSpec, oil_volume: v.oilVolume, oil_filter: v.oilFilter, spark_plug: v.sparkPlug, battery: v.battery,
      front_tire: v.frontTire, rear_tire: v.rearTire, chain_kit: v.chainKit, notes: v.notes, version: v.syncVersion, deleted_at: iso(v.deletedAt),
      created_at: iso(v.createdAt), updated_at: iso(v.updatedAt),
    })));
  }

  for await (const products of batches((after) => tx.product.findMany({ where: org, ...page(after) }))) {
    yield toRows("products", products.map((p) => ({
      id: p.id, sku: p.sku, barcode: p.barcode, oem_code: p.oemCode, manufacturer_code: p.manufacturerCode, name: p.name, category: p.category, brand: p.brand,
      unit: p.unit, location: p.location, cost_cents: cents(p.cost), price_cents: cents(p.price), min_stock_thousandths: thousandths(p.minStock),
      max_stock_thousandths: thousandths(p.maxStock), active: flag(p.active), default_nature: p.defaultNature, version: p.syncVersion,
      created_at: iso(p.createdAt), updated_at: iso(p.updatedAt),
    })));
  }

  // ponytail: o servidor não guarda a versão otimista do orçamento nem da OS. currentVersion e o nº de
  // trocas de status são a melhor aproximação; se divergir de outro PC, a edição seguinte vira conflito
  // visível na tela de Sincronização (nunca sobrescrita silenciosa). A observação da OS não depende disso:
  // ela confere o texto de onde partiu (WorkOrderNotesUpdated em apply-event.ts).
  // Filhos saem logo depois do lote dos pais, buscados pelo índice do pai.
  for await (const quotes of batches((after) => tx.quote.findMany({ where: org, ...page(after) }))) {
    yield toRows("quotes", quotes.map((q) => ({
      id: q.id, customer_id: q.customerId, vehicle_id: q.vehicleId, number: q.number, status: q.status, current_version: q.currentVersion, approved_version: q.approvedVersion,
      valid_until: iso(q.validUntil), expected_at: iso(q.expectedAt), notes: q.notes, total_cents: cents(q.total), discount_cents: cents(q.discount),
      approved_at: iso(q.approvedAt), approval_channel: q.approvalChannel, version: q.currentVersion, created_at: iso(q.createdAt), updated_at: iso(q.updatedAt),
    })));
    const parents = new Map(quotes.map((q) => [q.id, q]));
    for await (const items of batches((after) => tx.quoteItem.findMany({ where: { quoteId: { in: [...parents.keys()] } }, ...page(after) }))) {
      yield toRows("quote_items", items.map((i) => {
        const q = parents.get(i.quoteId)!;
        return {
          id: i.id, quote_id: i.quoteId, quote_version: i.version, type: i.type, description: i.description, product_id: i.productId, quantity_thousandths: thousandths(i.quantity),
          unit_price_cents: cents(i.unitPrice), unit_cost_cents: cents(i.unitCost), discount_cents: cents(i.discount), nature: i.nature, version: 1,
          created_at: iso(q.createdAt), updated_at: iso(q.updatedAt),
        };
      }));
    }
  }

  for await (const orders of batches((after) => tx.workOrder.findMany({ where: org, ...page(after), include: { _count: { select: { statusHistory: true } } } }))) {
    yield toRows("work_orders", orders.map((w) => ({
      id: w.id, customer_id: w.customerId, vehicle_id: w.vehicleId, quote_id: w.quoteId, number: w.number, status: w.status, entry_km: w.entryKm, exit_km: w.exitKm,
      complaint: w.complaint, diagnosis: w.diagnosis, notes: w.notes, entry_at: iso(w.entryAt), expected_at: iso(w.expectedAt), completed_at: iso(w.completedAt),
      delivered_at: iso(w.deliveredAt), total_cents: cents(w.total), mechanic_notes: w.mechanicNotes, mechanic_user_id: w.mechanicUserId, mechanic_name: w.mechanicName,
      parts_authorization: w.partsAuthorization, version: Math.max(1, w._count.statusHistory), created_at: iso(w.createdAt), updated_at: iso(w.updatedAt),
    })));
    const parents = new Map(orders.map((w) => [w.id, w]));
    const workOrderId = { in: [...parents.keys()] };
    for await (const items of batches((after) => tx.workOrderItem.findMany({ where: { workOrderId }, ...page(after) }))) {
      yield toRows("work_order_items", items.map((i) => {
        const w = parents.get(i.workOrderId)!;
        return {
          id: i.id, work_order_id: i.workOrderId, type: i.type, description: i.description, product_id: i.productId, quantity_thousandths: thousandths(i.quantity),
          unit_price_cents: cents(i.unitPrice), unit_cost_cents: cents(i.unitCost), nature: i.nature, version: 1, created_at: iso(w.createdAt), updated_at: iso(w.updatedAt),
        };
      }));
    }
    for await (const history of batches((after) => tx.workOrderStatusHistory.findMany({ where: { workOrderId }, ...page(after) }))) {
      yield toRows("work_order_status_history", history.map((h) => ({
        id: h.id, work_order_id: h.workOrderId, from_status: h.fromStatus, to_status: h.toStatus, user_id: h.userId, note: h.note, created_at: iso(h.createdAt),
      })));
    }
  }

  for await (const checklists of batches((after) => tx.checklistEntry.findMany({ where: org, ...page(after) }))) {
    yield toRows("checklist_entries", checklists.map((c) => ({
      id: c.id, work_order_id: c.workOrderId, user_id: c.userId, template_name: c.templateName, payload: JSON.stringify(c.payload ?? {}), signed_name: c.signedName, created_at: iso(c.createdAt),
    })));
  }

  for await (const reservations of batches((after) => tx.stockReservation.findMany({ where: org, ...page(after) }))) {
    yield toRows("stock_reservations", reservations.map((r) => ({
      id: r.id, product_id: r.productId, quote_id: r.quoteId, quantity_thousandths: thousandths(r.quantity), active: flag(r.active), released_at: iso(r.releasedAt),
      version: 1, created_at: iso(r.createdAt), updated_at: iso(r.releasedAt ?? r.createdAt),
    })));
  }

  // Estoque vai inteiro para todo papel: o saldo do balcão é a soma do ledger, e faltar a saída de uma
  // venda deixaria o "disponível" do mecânico maior que o real.
  for await (const movements of batches((after) => tx.stockMovement.findMany({ where: org, ...page(after) }))) {
    yield toRows("stock_movements", movements.map((m) => ({
      id: m.id, product_id: m.productId, work_order_id: m.workOrderId, type: m.type, quantity_thousandths: thousandths(m.quantity), unit_cost_cents: cents(m.unitCost),
      reference: m.reference, note: m.note, user_id: m.userId, created_at: iso(m.createdAt),
    })));
  }

  if (seesCash) {
    for await (const sales of batches((after) => tx.partSale.findMany({ where: org, ...page(after) }))) {
      yield toRows("part_sales", sales.map((s) => ({
        id: s.id, number: s.number, customer_id: s.customerId, total_cents: cents(s.total), payment_method: s.paymentMethod, status: s.status, note: s.note, user_id: s.userId,
        parts_authorization: s.partsAuthorization, version: 1, created_at: iso(s.createdAt), updated_at: iso(s.updatedAt),
      })));
      const parents = new Map(sales.map((s) => [s.id, s]));
      for await (const items of batches((after) => tx.partSaleItem.findMany({ where: { partSaleId: { in: [...parents.keys()] } }, ...page(after) }))) {
        yield toRows("part_sale_items", items.map((i) => {
          const s = parents.get(i.partSaleId)!;
          return {
            id: i.id, part_sale_id: i.partSaleId, product_id: i.productId, description: i.description, quantity_thousandths: thousandths(i.quantity), unit_price_cents: cents(i.unitPrice),
            unit_cost_cents: cents(i.unitCost), nature: i.nature, version: 1, created_at: iso(s.createdAt), updated_at: iso(s.updatedAt),
          };
        }));
      }
    }
  }

  if (seesFinance) {
    for await (const accounts of batches((after) => tx.financialAccount.findMany({ where: org, ...page(after) }))) {
      yield toRows("financial_accounts", accounts.map((a) => ({
        id: a.id, customer_id: a.customerId, type: a.type, description: a.description, amount_cents: cents(a.amount), due_date: iso(a.dueDate), paid_at: iso(a.paidAt),
        status: a.status, origin_type: a.originType, origin_id: a.originId, category: a.category, version: 1, created_at: iso(a.createdAt), updated_at: iso(a.updatedAt),
      })));
    }
    for await (const payments of batches((after) => tx.payment.findMany({ where: org, ...page(after) }))) {
      yield toRows("payments", payments.map((p) => ({
        id: p.id, financial_account_id: p.financialAccountId, amount_cents: cents(p.amount), method: p.method, reverses_payment_id: p.reversesPaymentId, user_id: p.userId,
        note: p.note, created_at: iso(p.createdAt),
      })));
    }
  }

  if (seesCash) {
    for await (const sessions of batches((after) => tx.cashSession.findMany({ where: org, ...page(after) }))) {
      yield toRows("cash_sessions", sessions.map((s) => ({
        id: s.id, opened_by_user_id: s.openedById, closed_by_user_id: s.closedById, opening_amount_cents: cents(s.openingAmount), closing_counted_cents: cents(s.closingCounted),
        opened_at: iso(s.openedAt), closed_at: iso(s.closedAt), version: 1, created_at: iso(s.openedAt), updated_at: iso(s.closedAt ?? s.openedAt),
      })));
      for await (const movements of batches((after) => tx.cashMovement.findMany({ where: { cashSessionId: { in: sessions.map((s) => s.id) } }, ...page(after) }))) {
        yield toRows("cash_movements", movements.map((m) => ({
          id: m.id, cash_session_id: m.cashSessionId, type: m.type, description: m.description, amount_cents: cents(m.amount), user_id: m.userId, created_at: iso(m.createdAt),
        })));
      }
    }
  }
}

/** Carga numa resposta JSON só (app da oficina antigo, que não lê o formato em lotes). */
export async function buildSyncSnapshot(tx: Tx, organizationId: string, role: RoleValue, now = new Date()): Promise<SyncSnapshot> {
  const snapshot: SyncSnapshot = { cursor: 0, covered: [], tables: {}, generatedAt: now.toISOString() };
  for await (const part of snapshotParts(tx, organizationId, role, now)) {
    if (part.type === "start") Object.assign(snapshot, { cursor: part.cursor, covered: part.covered, generatedAt: part.generatedAt });
    else if (part.type === "rows") (snapshot.tables[part.table] ??= []).push(...part.rows);
  }
  return snapshot;
}
