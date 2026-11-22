import { guardChanged } from "./transaction";
import { auditInsert } from "./audit";
import type { LocalDbExecutor } from "./bootstrap";
import { buildOutboxEvent, insertWithOutbox, outboxInsert, runStatements, type LocalWriteContext } from "./entity-write";

export type AccountTypeValue = "RECEIVABLE" | "PAYABLE";
export type AccountStatusValue = "OPEN" | "PAID" | "CANCELED" | "OVERDUE";

/** Status da conta depois de um estorno: volta a OPEN, salvo se for o recebível de uma OS cancelada (aí CANCELED). */
export const REVERSED_ACCOUNT_STATUS_SQL =
  "CASE WHEN origin_type = 'WORK_ORDER' AND EXISTS (SELECT 1 FROM work_orders w WHERE w.id = financial_accounts.origin_id AND w.organization_id = financial_accounts.organization_id AND w.status = 'CANCELED') THEN 'CANCELED' ELSE 'OPEN' END";

export type LocalFinancialAccountInput = {
  organizationId: string;
  type: AccountTypeValue;
  description: string;
  amountCents: number;
  /** ISO date (YYYY-MM-DD) or full ISO timestamp. */
  dueDate: string;
  userId: string;
  customerId?: string | null;
  originType?: string | null;
  originId?: string | null;
  category?: string | null;
};

export type LocalFinancialAccountRow = {
  id: string;
  organization_id: string;
  customer_id: string | null;
  type: AccountTypeValue;
  description: string;
  amount_cents: number;
  due_date: string;
  paid_at: string | null;
  status: AccountStatusValue;
  origin_type: string | null;
  origin_id: string | null;
  category: string | null;
  version: number;
  sync_status: string;
};

export type LocalPaymentRow = {
  id: string;
  financial_account_id: string;
  amount_cents: number;
  method: string;
  reverses_payment_id: string | null;
  user_id: string;
  note: string | null;
  created_at: string;
};

export async function createLocalFinancialAccount(db: LocalDbExecutor, input: LocalFinancialAccountInput, ctx: LocalWriteContext) {
  if (!["RECEIVABLE", "PAYABLE"].includes(input.type) || !Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error("Conta inválida.");
  const accountId = globalThis.crypto.randomUUID();
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "financial_accounts",
      id: accountId,
      entityType: "FinancialAccount",
      eventType: "FinancialAccountCreated",
      organizationId: input.organizationId,
      row: {
        customer_id: input.customerId ?? null,
        type: input.type,
        description: input.description,
        amount_cents: input.amountCents,
        due_date: input.dueDate,
        status: "OPEN",
        origin_type: input.originType ?? null,
        origin_id: input.originId ?? null,
        category: input.category ?? null,
      },
      payload: { ...input },
      extra: [auditInsert({ organizationId: input.organizationId, userId: input.userId, action: "finance.account.create", entity: "FinancialAccount", entityId: accountId, after: { type: input.type, amountCents: input.amountCents } }, { deviceId: ctx.deviceId, now: (ctx.now ?? new Date()).toISOString() })],
    },
    ctx,
  );
  return { accountId: id, outboxEventId };
}

export async function getLocalFinancialAccount(db: LocalDbExecutor, organizationId: string, accountId: string) {
  const [row] = await db.select<LocalFinancialAccountRow>("SELECT * FROM financial_accounts WHERE organization_id = ? AND id = ? AND deleted_at IS NULL", [organizationId, accountId]);
  return row ?? null;
}

export function listLocalFinancialAccounts(db: LocalDbExecutor, organizationId: string) {
  return db.select<LocalFinancialAccountRow>("SELECT * FROM financial_accounts WHERE organization_id = ? AND deleted_at IS NULL ORDER BY due_date, created_at", [organizationId]);
}

export function listLocalPayments(db: LocalDbExecutor, organizationId: string, accountId: string) {
  return db.select<LocalPaymentRow>("SELECT * FROM payments WHERE organization_id = ? AND financial_account_id = ? ORDER BY created_at, rowid", [organizationId, accountId]);
}

export type ReceivePaymentInput = { organizationId: string; accountId: string; amountCents: number; method: string; userId: string; note?: string | null };

// Payment = immutable event. Account status derives from it; confirmed payments are never deleted (see reverseLocalPayment).
export async function receiveLocalPayment(db: LocalDbExecutor, input: ReceivePaymentInput, ctx: LocalWriteContext) {
  const account = await getLocalFinancialAccount(db, input.organizationId, input.accountId);
  if (!account || account.status !== "OPEN") throw new Error("Conta inválida.");
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error("Valor inválido.");

  const now = (ctx.now ?? new Date()).toISOString();
  const paymentId = globalThis.crypto.randomUUID();
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "Payment", entityId: paymentId, eventType: "PaymentReceived", operation: "EVENT", payload: { ...input, id: paymentId, accountVersion: account.version + 1, receivedAt: now } },
    { ...ctx, now: new Date(now) },
  );
  await runStatements(db, [
    {
      sql: `INSERT INTO payments (id, organization_id, financial_account_id, amount_cents, method, reverses_payment_id, user_id, note, sync_status, device_id, created_at)
            VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 'PENDING', ?, ?)`,
      params: [paymentId, input.organizationId, input.accountId, input.amountCents, input.method, input.userId, input.note ?? null, ctx.deviceId, now],
    },
    {
      sql: "UPDATE financial_accounts SET status = 'PAID', paid_at = ?, version = version + 1, sync_status = 'PENDING', updated_at = ? WHERE id = ? AND organization_id = ? AND version = ?",
      params: [now, now, input.accountId, input.organizationId, account.version],
    },
    guardChanged(),
    auditInsert({ organizationId: input.organizationId, userId: input.userId, action: "payment.receive", entity: "FinancialAccount", entityId: input.accountId, after: { paymentId, amountCents: input.amountCents, method: input.method } }, { deviceId: ctx.deviceId, now }),
    outboxInsert(event),
  ]);
  return { paymentId, outboxEventId: event.id };
}

export type ReversePaymentInput = { organizationId: string; paymentId: string; userId: string; note?: string | null };

export async function reverseLocalPayment(db: LocalDbExecutor, input: ReversePaymentInput, ctx: LocalWriteContext) {
  const [payment] = await db.select<LocalPaymentRow>("SELECT * FROM payments WHERE organization_id = ? AND id = ?", [input.organizationId, input.paymentId]);
  if (!payment) throw new Error("Pagamento não encontrado.");
  if (payment.reverses_payment_id) throw new Error("Estorno não pode ser estornado.");
  const [existing] = await db.select<{ id: string }>("SELECT id FROM payments WHERE organization_id = ? AND reverses_payment_id = ?", [input.organizationId, input.paymentId]);
  if (existing) throw new Error("Pagamento já estornado.");
  const account = await getLocalFinancialAccount(db, input.organizationId, payment.financial_account_id);
  if (!account) throw new Error("Conta inválida.");

  const now = (ctx.now ?? new Date()).toISOString();
  const reversalId = globalThis.crypto.randomUUID();
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "Payment", entityId: reversalId, eventType: "PaymentReversed", operation: "EVENT", payload: { ...input, id: reversalId, amountCents: -payment.amount_cents, accountId: account.id, accountVersion: account.version + 1, reversedAt: now } },
    { ...ctx, now: new Date(now) },
  );
  await runStatements(db, [
    {
      sql: `INSERT INTO payments (id, organization_id, financial_account_id, amount_cents, method, reverses_payment_id, user_id, note, sync_status, device_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      params: [reversalId, input.organizationId, account.id, -payment.amount_cents, payment.method, payment.id, input.userId, input.note ?? null, ctx.deviceId, now],
    },
    {
      // estorno de conta de OS cancelada volta para CANCELADA, não para "a receber" (mesma regra no servidor e no apply-remote)
      sql: `UPDATE financial_accounts SET status = ${REVERSED_ACCOUNT_STATUS_SQL}, paid_at = NULL, version = version + 1, sync_status = 'PENDING', updated_at = ? WHERE id = ? AND organization_id = ? AND version = ?`,
      params: [now, account.id, input.organizationId, account.version],
    },
    guardChanged(),
    auditInsert({ organizationId: input.organizationId, userId: input.userId, action: "payment.reverse", entity: "FinancialAccount", entityId: account.id, before: { paymentId: payment.id }, after: { reversalId, note: input.note ?? null } }, { deviceId: ctx.deviceId, now }),
    outboxInsert(event),
  ]);
  return { reversalId, outboxEventId: event.id };
}
