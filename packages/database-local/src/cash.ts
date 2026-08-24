import { guardChanged } from "./transaction";
import { auditInsert } from "./audit";
import type { LocalDbExecutor } from "./bootstrap";
import { buildOutboxEvent, outboxInsert, runStatements, type LocalWriteContext } from "./entity-write";

export const cashMovementTypes = ["SALE", "RECEIPT", "WITHDRAWAL", "SUPPLY", "EXPENSE", "CORRECTION"] as const;
export type CashMovementTypeValue = (typeof cashMovementTypes)[number];

export type LocalCashSessionRow = {
  id: string;
  organization_id: string;
  opened_by_user_id: string;
  closed_by_user_id: string | null;
  opening_amount_cents: number;
  closing_counted_cents: number | null;
  opened_at: string;
  closed_at: string | null;
  version: number;
};

export async function getOpenLocalCashSession(db: LocalDbExecutor, organizationId: string) {
  const [row] = await db.select<LocalCashSessionRow>("SELECT * FROM cash_sessions WHERE organization_id = ? AND closed_at IS NULL AND deleted_at IS NULL", [organizationId]);
  return row ?? null;
}

export async function openLocalCash(db: LocalDbExecutor, input: { organizationId: string; openingAmountCents: number; userId: string }, ctx: LocalWriteContext) {
  if (await getOpenLocalCashSession(db, input.organizationId)) throw new Error("Já existe caixa aberto.");
  if (!Number.isInteger(input.openingAmountCents) || input.openingAmountCents < 0) throw new Error("Valor de abertura inválido.");

  const now = (ctx.now ?? new Date()).toISOString();
  const cashSessionId = globalThis.crypto.randomUUID();
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "CashSession", entityId: cashSessionId, eventType: "CashOpened", operation: "CREATE", payload: { ...input, id: cashSessionId, openedAt: now } },
    { ...ctx, now: new Date(now) },
  );
  await runStatements(db, [
    {
      sql: `INSERT INTO cash_sessions (id, organization_id, opened_by_user_id, opening_amount_cents, opened_at, version, sync_status, device_id, created_by_device_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 1, 'PENDING', ?, ?, ?, ?)`,
      params: [cashSessionId, input.organizationId, input.userId, input.openingAmountCents, now, ctx.deviceId, ctx.deviceId, now, now],
    },
    auditInsert({ organizationId: input.organizationId, userId: input.userId, action: "cash.open", entity: "CashSession", entityId: cashSessionId, after: { openingAmountCents: input.openingAmountCents } }, { deviceId: ctx.deviceId, now }),
    outboxInsert(event),
  ]);
  return { cashSessionId, outboxEventId: event.id };
}

export type LocalCashMovementInput = {
  organizationId: string;
  type: CashMovementTypeValue;
  description: string;
  /** Signed cents: positive enters the drawer, negative leaves it. */
  amountCents: number;
  userId: string;
  correctsMovementId?: string | null;
};

export async function createLocalCashMovement(db: LocalDbExecutor, input: LocalCashMovementInput, ctx: LocalWriteContext) {
  const session = await getOpenLocalCashSession(db, input.organizationId);
  if (!session) throw new Error("Abra o caixa primeiro.");
  if (!cashMovementTypes.includes(input.type) || !Number.isInteger(input.amountCents) || input.amountCents === 0) throw new Error("Movimento inválido.");

  const now = (ctx.now ?? new Date()).toISOString();
  const movementId = globalThis.crypto.randomUUID();
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "CashMovement", entityId: movementId, eventType: "CashMovementCreated", operation: "EVENT", payload: { ...input, id: movementId, cashSessionId: session.id } },
    { ...ctx, now: new Date(now) },
  );
  await runStatements(db, [
    {
      sql: `INSERT INTO cash_movements (id, organization_id, cash_session_id, type, description, amount_cents, user_id, corrects_movement_id, sync_status, device_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      params: [movementId, input.organizationId, session.id, input.type, input.description, input.amountCents, input.userId, input.correctsMovementId ?? null, ctx.deviceId, now],
    },
    outboxInsert(event),
  ]);
  return { movementId, cashSessionId: session.id, outboxEventId: event.id };
}

export async function getLocalCashExpectedCents(db: LocalDbExecutor, organizationId: string, cashSessionId: string) {
  const [session] = await db.select<{ opening_amount_cents: number }>("SELECT opening_amount_cents FROM cash_sessions WHERE organization_id = ? AND id = ?", [organizationId, cashSessionId]);
  const [sum] = await db.select<{ total: number | null }>("SELECT SUM(amount_cents) AS total FROM cash_movements WHERE organization_id = ? AND cash_session_id = ?", [organizationId, cashSessionId]);
  return (session?.opening_amount_cents ?? 0) + (sum?.total ?? 0);
}

// Closed sessions are frozen: no further movements (createLocalCashMovement only targets the open one) and no silent edits.
export async function closeLocalCash(db: LocalDbExecutor, input: { organizationId: string; closingCountedCents: number; userId: string }, ctx: LocalWriteContext) {
  const session = await getOpenLocalCashSession(db, input.organizationId);
  if (!session) throw new Error("Sem caixa aberto.");
  if (!Number.isInteger(input.closingCountedCents) || input.closingCountedCents < 0) throw new Error("Valor contado inválido.");

  const now = (ctx.now ?? new Date()).toISOString();
  const expectedCents = await getLocalCashExpectedCents(db, input.organizationId, session.id);
  const differenceCents = input.closingCountedCents - expectedCents;
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "CashSession", entityId: session.id, eventType: "CashClosed", operation: "UPDATE", payload: { ...input, closedAt: now, expectedCents, differenceCents, version: session.version + 1 } },
    { ...ctx, now: new Date(now) },
  );
  await runStatements(db, [
    {
      sql: "UPDATE cash_sessions SET closed_at = ?, closed_by_user_id = ?, closing_counted_cents = ?, version = version + 1, sync_status = 'PENDING', updated_at = ? WHERE id = ? AND organization_id = ? AND closed_at IS NULL AND version = ?",
      params: [now, input.userId, input.closingCountedCents, now, session.id, input.organizationId, session.version],
    },
    guardChanged(),
    auditInsert({ organizationId: input.organizationId, userId: input.userId, action: "cash.close", entity: "CashSession", entityId: session.id, after: { expectedCents, countedCents: input.closingCountedCents, differenceCents } }, { deviceId: ctx.deviceId, now }),
    outboxInsert(event),
  ]);
  if (await getOpenLocalCashSession(db, input.organizationId)) throw new Error("Caixa mudou durante o fechamento; recarregue.");
  return { cashSessionId: session.id, expectedCents, differenceCents, outboxEventId: event.id };
}
