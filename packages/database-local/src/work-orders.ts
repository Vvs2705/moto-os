import { guardChanged } from "./transaction";
import { assertPartNatureAuthorization, assertWorkOrderReopen, assertWorkOrderTransition, type PartNature, type WorkOrderStatusValue } from "../../domain/src";
import { workOrderItemId } from "../../sync/src/ids";
import type { LocalDbExecutor } from "./bootstrap";
import { auditInsert } from "./audit";
import { buildWorkOrderStockConsumption, getLocalStockAvailability } from "./stock";
import { buildOutboxEvent, outboxInsert, runStatements, type LocalWriteContext, type SqlStatement, type SqlValue } from "./entity-write";

export type LocalWorkOrderInput = {
  organizationId: string;
  customerId: string;
  vehicleId: string;
  entryKm: number;
  userId: string;
  complaint?: string | null;
  quoteId?: string | null;
  expectedAt?: string | null;
};

export type LocalWorkOrderRow = {
  id: string;
  organization_id: string;
  customer_id: string;
  vehicle_id: string;
  quote_id: string | null;
  number: string;
  status: WorkOrderStatusValue;
  entry_km: number;
  complaint: string | null;
  total_cents: number;
  version: number;
  sync_status: string;
  entry_at: string;
  completed_at: string | null;
  delivered_at: string | null;
  diagnosis: string | null;
  /** Interno — nunca vai para o portal do cliente. */
  mechanic_notes: string | null;
  mechanic_user_id: string | null;
  mechanic_name: string | null;
  /** Autorização expressa do cliente p/ peça não original (CDC art. 21/70); null quando todas originais. */
  parts_authorization: string | null;
};

export type LocalWorkOrderHistoryRow = {
  id: string;
  work_order_id: string;
  from_status: WorkOrderStatusValue | null;
  to_status: WorkOrderStatusValue;
  user_id: string;
  note: string | null;
  created_at: string;
};

// Numbers are allocated per device so two offline machines never collide; the server may assign the
// official sequential number on sync and keep this one as the local reference.
async function nextLocalWorkOrderNumber(db: LocalDbExecutor, organizationId: string, deviceId: string, now: Date) {
  const year = now.getUTCFullYear();
  const prefix = `OS-${year}-${deviceId.slice(0, 4).toUpperCase()}-`;
  const [row] = await db.select<{ n: number }>(
    "SELECT COUNT(*) AS n FROM work_orders WHERE organization_id = ? AND created_by_device_id = ? AND number LIKE ?",
    [organizationId, deviceId, `${prefix}%`],
  );
  return `${prefix}${String((row?.n ?? 0) + 1).padStart(6, "0")}`;
}

function historyInsert(input: { id: string; organizationId: string; workOrderId: string; from: WorkOrderStatusValue | null; to: WorkOrderStatusValue; userId: string; note: string | null; deviceId: string; now: string }) {
  return {
    sql: `INSERT INTO work_order_status_history (id, organization_id, work_order_id, from_status, to_status, user_id, note, sync_status, device_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
    params: [input.id, input.organizationId, input.workOrderId, input.from, input.to, input.userId, input.note, input.deviceId, input.now],
  };
}

export type WorkOrderItemInput = {
  type: string;
  description: string;
  productId?: string | null;
  quantityThousandths: number;
  unitPriceCents: number;
  unitCostCents: number;
  nature?: PartNature | null;
  /** Chave do id derivado (packages/sync/src/ids.ts): o id do item de orçamento de origem, se houver. */
  sourceKey?: string;
};

async function assertVehicleBelongsToCustomer(db: LocalDbExecutor, organizationId: string, customerId: string, vehicleId: string) {
  if (!customerId) throw new Error("Toda ordem de serviço precisa de um cliente vinculado.");
  if (!vehicleId) throw new Error("Toda ordem de serviço precisa de uma moto vinculada.");
  const rows = await db.select<{ customer_id: string }>(
    "SELECT customer_id FROM vehicles WHERE id = ? AND organization_id = ?",
    [vehicleId, organizationId],
  );
  if (!rows.length) throw new Error("Moto não encontrada nesta oficina.");
  if (rows[0].customer_id !== customerId) throw new Error("Esta moto está cadastrada para outro cliente.");
}

export type WorkOrderCreateSpec = LocalWorkOrderInput & {
  status?: WorkOrderStatusValue;
  items?: WorkOrderItemInput[];
  totalCents?: number;
  historyNote?: string | null;
  /** Autorização expressa do cliente para peça não original (CDC art. 21/70). */
  partsAuthorization?: string | null;
};

// Statements for a new work order (row + items + initial history). Shared by createLocalWorkOrder and quote approval
// so both paths commit in one batch. Outbox event is NOT included: the caller decides which event describes the write.
export async function buildWorkOrderCreateStatements(db: LocalDbExecutor, input: WorkOrderCreateSpec, ctx: LocalWriteContext) {
  // Toda OS é de um cliente e de uma moto DELE. Sem isso o portal e o histórico por veículo
  // apontam para a pessoa errada — e é o portal que mostra a OS a quem informa o CPF.
  await assertVehicleBelongsToCustomer(db, input.organizationId, input.customerId, input.vehicleId);

  const now = ctx.now ?? new Date();
  const nowIso = now.toISOString();
  const number = await nextLocalWorkOrderNumber(db, input.organizationId, ctx.deviceId, now);
  const workOrderId = globalThis.crypto.randomUUID();
  const historyId = globalThis.crypto.randomUUID();
  const status: WorkOrderStatusValue = input.status ?? "OPEN";
  const items = input.items ?? [];
  // Peça não original (equivalente/recondicionada/usada) exige autorização registrada. Aqui, antes de
  // montar o lote (não há UPDATE otimista neste build): a OS nunca nasce com peça não autorizada.
  assertPartNatureAuthorization(items, input.partsAuthorization);

  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO work_orders (id, organization_id, customer_id, vehicle_id, quote_id, number, status, entry_km, complaint, entry_at, expected_at, total_cents, parts_authorization,
              version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [workOrderId, input.organizationId, input.customerId, input.vehicleId, input.quoteId ?? null, number, status, input.entryKm, input.complaint ?? null,
        nowIso, input.expectedAt ?? null, input.totalCents ?? 0, input.partsAuthorization ?? null, ctx.deviceId, ctx.deviceId, nowIso, nowIso],
    },
    ...items.map((item, index) => ({
      sql: `INSERT INTO work_order_items (id, organization_id, work_order_id, type, description, product_id, quantity_thousandths, unit_price_cents, unit_cost_cents, nature,
              version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [workOrderItemId(workOrderId, item.sourceKey ?? String(index)), input.organizationId, workOrderId, item.type, item.description, item.productId ?? null, item.quantityThousandths,
        item.unitPriceCents, item.unitCostCents, item.nature ?? null, ctx.deviceId, ctx.deviceId, nowIso, nowIso] as SqlValue[],
    })),
    historyInsert({ id: historyId, organizationId: input.organizationId, workOrderId, from: null, to: status, userId: input.userId, note: input.historyNote ?? null, deviceId: ctx.deviceId, now: nowIso }),
  ];
  return { workOrderId, number, historyId, status, statements };
}

export async function createLocalWorkOrder(db: LocalDbExecutor, input: LocalWorkOrderInput, ctx: LocalWriteContext) {
  const built = await buildWorkOrderCreateStatements(db, input, ctx);
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "WorkOrder", entityId: built.workOrderId, eventType: "WorkOrderCreated", operation: "CREATE",
      payload: { ...input, id: built.workOrderId, number: built.number, status: built.status, historyId: built.historyId } },
    ctx,
  );
  await runStatements(db, [...built.statements, outboxInsert(event)]);
  return { workOrderId: built.workOrderId, number: built.number, outboxEventId: event.id };
}

export async function getLocalWorkOrder(db: LocalDbExecutor, organizationId: string, workOrderId: string) {
  const [row] = await db.select<LocalWorkOrderRow>("SELECT * FROM work_orders WHERE organization_id = ? AND id = ? AND deleted_at IS NULL", [organizationId, workOrderId]);
  return row ?? null;
}

export function listLocalWorkOrders(db: LocalDbExecutor, organizationId: string) {
  return db.select<LocalWorkOrderRow>("SELECT * FROM work_orders WHERE organization_id = ? AND deleted_at IS NULL ORDER BY entry_at DESC", [organizationId]);
}

export function listLocalWorkOrderHistory(db: LocalDbExecutor, organizationId: string, workOrderId: string) {
  return db.select<LocalWorkOrderHistoryRow>(
    "SELECT * FROM work_order_status_history WHERE organization_id = ? AND work_order_id = ? ORDER BY created_at, rowid",
    [organizationId, workOrderId],
  );
}

export type ChangeWorkOrderStatusInput = {
  organizationId: string;
  workOrderId: string;
  to: WorkOrderStatusValue;
  userId: string;
  note?: string | null;
};

export type PendingWorkOrderPart = {
  productId: string;
  description: string;
  remainingThousandths: number;
  unitCostCents: number;
};

/**
 * Peças da OS que ainda não saíram do estoque, POR PRODUTO: planejado nos itens menos o que já saiu
 * pelo ledger daquela OS. O consumido é derivado dos `stock_movements` (que sincronizam) em vez de
 * um contador na linha do item (que era local do dispositivo) — senão a bancada B puxa a OS com o
 * contador zerado, conclui, e dá baixa em dobro.
 */
export async function listPendingWorkOrderParts(db: LocalDbExecutor, organizationId: string, workOrderId: string): Promise<PendingWorkOrderPart[]> {
  const rows = await db.select<{ product_id: string; description: string; remaining: number; unit_cost_cents: number }>(
    `SELECT i.product_id AS product_id, MIN(i.description) AS description, MAX(i.unit_cost_cents) AS unit_cost_cents,
            SUM(i.quantity_thousandths) + COALESCE((SELECT SUM(m.quantity_thousandths) FROM stock_movements m
              WHERE m.organization_id = i.organization_id AND m.work_order_id = i.work_order_id AND m.product_id = i.product_id), 0) AS remaining
     FROM work_order_items i
     WHERE i.organization_id = ? AND i.work_order_id = ? AND i.type = 'PART' AND i.product_id IS NOT NULL AND i.deleted_at IS NULL
     GROUP BY i.product_id
     HAVING remaining > 0`,
    [organizationId, workOrderId],
  );
  return rows.map((r) => ({ productId: r.product_id, description: r.description, remainingThousandths: r.remaining, unitCostCents: r.unit_cost_cents }));
}

// Transition is validated by packages/domain (never only in UI); update + history + outbox commit together.
export async function changeLocalWorkOrderStatus(db: LocalDbExecutor, input: ChangeWorkOrderStatusInput, ctx: LocalWriteContext) {
  const current = await getLocalWorkOrder(db, input.organizationId, input.workOrderId);
  if (!current) throw new Error("OS não encontrada.");
  assertWorkOrderTransition(current.status, input.to);

  // Ao CONCLUIR, as peças do orçamento saem do estoque sozinhas — o operador não precisa
  // consumir item por item. Se faltar saldo, a transição é bloqueada nomeando a peça,
  // para o ledger nunca ficar mentindo sobre o que existe na prateleira.
  const autoParts = input.to === "COMPLETED" ? await listPendingWorkOrderParts(db, input.organizationId, input.workOrderId) : [];
  for (const part of autoParts) {
    const [availability] = await getLocalStockAvailability(db, input.organizationId, part.productId);
    if ((availability?.stock ?? 0) < part.remainingThousandths) {
      throw new Error(`Estoque insuficiente de ${part.description} para concluir a OS: saldo ${(availability?.stock ?? 0) / 1000}, faltam ${part.remainingThousandths / 1000}. Registre a entrada da peça e conclua novamente.`);
    }
  }

  const now = (ctx.now ?? new Date()).toISOString();
  const historyId = globalThis.crypto.randomUUID();
  const event = buildOutboxEvent(
    {
      organizationId: input.organizationId,
      entityType: "WorkOrder",
      entityId: input.workOrderId,
      eventType: "WorkOrderStatusChanged",
      operation: "UPDATE",
      payload: { from: current.status, to: input.to, userId: input.userId, note: input.note ?? null, version: current.version + 1, historyId },
    },
    { ...ctx, now: new Date(now) },
  );
  const completedAt = input.to === "COMPLETED" ? now : null;
  const deliveredAt = input.to === "DELIVERED" ? now : null;

  // A baixa automática entra NO MESMO lote da transição: OS concluída sem o movimento de estoque é
  // peça cobrada do cliente e prateleira mentindo — falhar no meio não pode deixar metade gravada.
  const consumptions = [];
  for (const part of autoParts) {
    consumptions.push(await buildWorkOrderStockConsumption(
      db,
      { organizationId: input.organizationId, productId: part.productId, workOrderId: input.workOrderId, quantityThousandths: part.remainingThousandths, userId: input.userId },
      ctx,
    ));
  }

  await runStatements(db, [
    {
      sql: `UPDATE work_orders SET status = ?, version = version + 1, sync_status = 'PENDING', updated_at = ?,
              completed_at = COALESCE(?, completed_at), delivered_at = COALESCE(?, delivered_at)
            WHERE id = ? AND organization_id = ? AND version = ?`,
      params: [input.to, now, completedAt, deliveredAt, input.workOrderId, input.organizationId, current.version],
    },
    guardChanged(), // precisa vir IMEDIATAMENTE após o UPDATE otimista (changes() é da última statement)
    historyInsert({ id: historyId, organizationId: input.organizationId, workOrderId: input.workOrderId, from: current.status, to: input.to, userId: input.userId, note: input.note ?? null, deviceId: ctx.deviceId, now }),
    outboxInsert(event),
    ...consumptions.flatMap((c) => c.statements),
    ...(input.to === "CANCELED" ? workOrderCancellationStatements(input.organizationId, input.workOrderId, current.quote_id, now) : []),
  ]);

  const updated = await getLocalWorkOrder(db, input.organizationId, input.workOrderId);
  if (!updated || updated.version !== current.version + 1) {
    throw new Error("Esta OS foi alterada em outro balcão ao mesmo tempo. Recarregue e tente de novo.");
  }

  return { historyId, outboxEventId: event.id, status: updated.status, autoConsumed: autoParts.length };
}

/**
 * Efeito de cancelar a OS: solta as reservas do orçamento e cancela o recebível que ainda está em aberto
 * (conta já paga fica: devolução é estorno). É efeito derivado do evento WorkOrderStatusChanged — o servidor
 * (lib/sync/apply-event.ts) e o apply-remote fazem o mesmo —, por isso não gera evento próprio nem muda versão.
 */
export function workOrderCancellationStatements(organizationId: string, workOrderId: string, quoteId: string | null, when: string): SqlStatement[] {
  const statements: SqlStatement[] = [
    { sql: "UPDATE financial_accounts SET status = 'CANCELED', updated_at = ? WHERE organization_id = ? AND origin_type = 'WORK_ORDER' AND origin_id = ? AND status = 'OPEN'", params: [when, organizationId, workOrderId] },
  ];
  if (quoteId) statements.unshift({ sql: "UPDATE stock_reservations SET active = 0, released_at = ? WHERE organization_id = ? AND quote_id = ? AND active = 1", params: [when, organizationId, quoteId] });
  return statements;
}

export type ReopenWorkOrderInput ={ organizationId: string; workOrderId: string; userId: string; reason: string };

// Finished work orders never change silently: reopen requires a reason and leaves history + audit + sync event.
export async function reopenLocalWorkOrder(db: LocalDbExecutor, input: ReopenWorkOrderInput, ctx: LocalWriteContext) {
  const current = await getLocalWorkOrder(db, input.organizationId, input.workOrderId);
  if (!current) throw new Error("OS não encontrada.");
  assertWorkOrderReopen(current.status, input.reason);

  const now = (ctx.now ?? new Date()).toISOString();
  const historyId = globalThis.crypto.randomUUID();
  const note = `Reabertura: ${input.reason.trim()}`;
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "WorkOrder", entityId: input.workOrderId, eventType: "WorkOrderReopened", operation: "UPDATE",
      payload: { from: current.status, to: "IN_PROGRESS", reason: input.reason.trim(), userId: input.userId, historyId, version: current.version + 1 } },
    { ...ctx, now: new Date(now) },
  );
  await runStatements(db, [
    {
      sql: "UPDATE work_orders SET status = 'IN_PROGRESS', completed_at = NULL, delivered_at = NULL, version = version + 1, sync_status = 'PENDING', updated_at = ? WHERE id = ? AND organization_id = ? AND version = ?",
      params: [now, input.workOrderId, input.organizationId, current.version],
    },
    guardChanged(),
    historyInsert({ id: historyId, organizationId: input.organizationId, workOrderId: input.workOrderId, from: current.status, to: "IN_PROGRESS", userId: input.userId, note, deviceId: ctx.deviceId, now }),
    auditInsert({ organizationId: input.organizationId, userId: input.userId, action: "work_order.reopen", entity: "WorkOrder", entityId: input.workOrderId, before: { status: current.status }, after: { status: "IN_PROGRESS", reason: input.reason.trim() } }, { deviceId: ctx.deviceId, now }),
    outboxInsert(event),
  ]);

  const updated = await getLocalWorkOrder(db, input.organizationId, input.workOrderId);
  if (!updated || updated.version !== current.version + 1) throw new Error("Esta OS foi alterada em outro balcão ao mesmo tempo. Recarregue e tente de novo.");
  return { historyId, outboxEventId: event.id };
}

export type UpdateMechanicNotesInput = {
  organizationId: string;
  workOrderId: string;
  baseVersion: number;
  userId: string;
  /** Anotação interna da bancada. NUNCA é enviada ao portal do cliente. */
  mechanicNotes?: string | null;
  /** Mecânico responsável — sai no comprovante do cliente. */
  mechanicUserId?: string | null;
  mechanicName?: string | null;
};

export async function updateLocalWorkOrderNotes(db: LocalDbExecutor, input: UpdateMechanicNotesInput, ctx: LocalWriteContext) {
  const columns: Record<string, SqlValue> = {};
  if (input.mechanicNotes !== undefined) columns.mechanic_notes = input.mechanicNotes ?? null;
  if (input.mechanicUserId !== undefined) columns.mechanic_user_id = input.mechanicUserId ?? null;
  if (input.mechanicName !== undefined) columns.mechanic_name = input.mechanicName ?? null;
  if (Object.keys(columns).length === 0) throw new Error("Nenhum campo para atualizar.");

  // Texto de onde a edição partiu: o servidor e os outros PCs só aceitam se a observação ainda for esta
  // (compare-and-set do conteúdo — ver WorkOrderNotesUpdated em lib/sync/apply-event.ts).
  const [current] = await db.select<{ mechanic_notes: string | null; mechanic_name: string | null }>(
    "SELECT mechanic_notes, mechanic_name FROM work_orders WHERE id = ? AND organization_id = ? AND version = ?", [input.workOrderId, input.organizationId, input.baseVersion]);
  if (!current) throw new Error("Esta OS foi alterada em outro balcão ao mesmo tempo. Recarregue e tente de novo.");
  // campo não informado = não muda (antes ia null no evento e o servidor apagava o que estava lá)
  const next = {
    mechanicNotes: input.mechanicNotes !== undefined ? (input.mechanicNotes ?? null) : current.mechanic_notes,
    mechanicName: input.mechanicName !== undefined ? (input.mechanicName ?? null) : current.mechanic_name,
  };

  const now = (ctx.now ?? new Date()).toISOString();
  const keys = Object.keys(columns);
  const event = buildOutboxEvent(
    {
      organizationId: input.organizationId, entityType: "WorkOrder", entityId: input.workOrderId,
      eventType: "WorkOrderNotesUpdated", operation: "UPDATE",
      // a observação viaja para o servidor (é dado da oficina), mas nunca para o portal
      payload: {
        ...next, mechanicUserId: input.mechanicUserId ?? null, baseVersion: input.baseVersion, resultVersion: input.baseVersion + 1, userId: input.userId,
        previous: { mechanicNotes: current.mechanic_notes, mechanicName: current.mechanic_name },
      },
    },
    { ...ctx, now: new Date(now) },
  );

  await runStatements(db, [
    {
      sql: `UPDATE work_orders SET ${keys.map((k) => `${k} = ?`).join(", ")}, version = version + 1, sync_status = 'PENDING', updated_at = ?
            WHERE id = ? AND organization_id = ? AND version = ?`,
      params: [...keys.map((k) => columns[k]), now, input.workOrderId, input.organizationId, input.baseVersion],
    },
    guardChanged(),
    outboxInsert(event),
  ]);
  return { outboxEventId: event.id, resultVersion: input.baseVersion + 1 };
}

/** Histórico de atendimentos de uma moto — pedido pelo cliente e usado na ficha do veículo. */
export function listLocalWorkOrdersByVehicle(db: LocalDbExecutor, organizationId: string, vehicleId: string) {
  return db.select<LocalWorkOrderRow>(
    "SELECT * FROM work_orders WHERE organization_id = ? AND vehicle_id = ? AND deleted_at IS NULL ORDER BY entry_at DESC",
    [organizationId, vehicleId],
  );
}

export function listLocalWorkOrdersByCustomer(db: LocalDbExecutor, organizationId: string, customerId: string) {
  return db.select<LocalWorkOrderRow>(
    "SELECT * FROM work_orders WHERE organization_id = ? AND customer_id = ? AND deleted_at IS NULL ORDER BY entry_at DESC",
    [organizationId, customerId],
  );
}
