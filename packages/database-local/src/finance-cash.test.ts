import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { closeLocalCash, createLocalCashMovement, getOpenLocalCashSession, openLocalCash } from "./cash";
import { bindDeviceToOrganization } from "./devices";
import { createLocalFinancialAccount, getLocalFinancialAccount, listLocalPayments, receiveLocalPayment, reverseLocalPayment } from "./finance";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  return { db, executor, ctx: { deviceId } };
}

describe("local finance", () => {
  it("receives a payment as an immutable event, marks the account paid and audits it", async () => {
    const { db, executor, ctx } = await setup();
    const { accountId } = await createLocalFinancialAccount(executor, { organizationId: "org-1", type: "RECEIVABLE", description: "OS 1", amountCents: 5_000, dueDate: "2026-08-30", userId: "user-1" }, ctx);

    const { paymentId } = await receiveLocalPayment(executor, { organizationId: "org-1", accountId, amountCents: 5_000, method: "PIX", userId: "user-1" }, ctx);

    expect(await getLocalFinancialAccount(executor, "org-1", accountId)).toMatchObject({ status: "PAID", version: 2 });
    expect(await listLocalPayments(executor, "org-1", accountId)).toMatchObject([{ id: paymentId, amount_cents: 5_000, method: "PIX", reverses_payment_id: null }]);
    expect(db.prepare("SELECT action, entity, entity_id FROM audit_logs ORDER BY rowid").all()).toEqual([
      { action: "finance.account.create", entity: "FinancialAccount", entity_id: accountId },
      { action: "payment.receive", entity: "FinancialAccount", entity_id: accountId },
    ]);
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ?").get(paymentId)).toEqual({ event_type: "PaymentReceived" });

    await expect(receiveLocalPayment(executor, { organizationId: "org-1", accountId, amountCents: 1, method: "PIX", userId: "u" }, ctx)).rejects.toThrow(/Conta inválida/);
    await expect(createLocalFinancialAccount(executor, { organizationId: "org-1", type: "PAYABLE", description: "x", amountCents: 0, dueDate: "2026-08-30", userId: "u" }, ctx)).rejects.toThrow(/Conta inválida/);
  });

  it("paga uma despesa (PAYABLE) com categoria — caminho novo do controle de saída", async () => {
    const { executor, ctx } = await setup();
    const { accountId } = await createLocalFinancialAccount(executor, { organizationId: "org-1", type: "PAYABLE", description: "Comissão / mão de obra — João", amountCents: 20_000, dueDate: "2026-08-30", userId: "user-1", category: "COMISSAO" }, ctx);
    expect(await getLocalFinancialAccount(executor, "org-1", accountId)).toMatchObject({ type: "PAYABLE", category: "COMISSAO", status: "OPEN" });

    const { paymentId } = await receiveLocalPayment(executor, { organizationId: "org-1", accountId, amountCents: 20_000, method: "DINHEIRO", userId: "user-1" }, ctx);
    expect(await getLocalFinancialAccount(executor, "org-1", accountId)).toMatchObject({ status: "PAID" });
    expect(await listLocalPayments(executor, "org-1", accountId)).toMatchObject([{ id: paymentId, amount_cents: 20_000, method: "DINHEIRO" }]);
  });

  it("never deletes a payment: reversal is a compensating event that reopens the account", async () => {
    const { db, executor, ctx } = await setup();
    const { accountId } = await createLocalFinancialAccount(executor, { organizationId: "org-1", type: "RECEIVABLE", description: "OS 1", amountCents: 5_000, dueDate: "2026-08-30", userId: "user-1" }, ctx);
    const { paymentId } = await receiveLocalPayment(executor, { organizationId: "org-1", accountId, amountCents: 5_000, method: "PIX", userId: "user-1" }, ctx);

    const { reversalId } = await reverseLocalPayment(executor, { organizationId: "org-1", paymentId, userId: "user-1", note: "Pix duplicado" }, ctx);

    expect(await getLocalFinancialAccount(executor, "org-1", accountId)).toMatchObject({ status: "OPEN", paid_at: null, version: 3 });
    expect(await listLocalPayments(executor, "org-1", accountId)).toMatchObject([
      { id: paymentId, amount_cents: 5_000 },
      { id: reversalId, amount_cents: -5_000, reverses_payment_id: paymentId },
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM payments").get()).toEqual({ n: 2 });
    await expect(reverseLocalPayment(executor, { organizationId: "org-1", paymentId, userId: "u" }, ctx)).rejects.toThrow(/já estornado/);
  });
});

describe("local cash", () => {
  it("allows one open session per organization, movements only while open, and freezes on close", async () => {
    const { db, executor, ctx } = await setup();
    await expect(createLocalCashMovement(executor, { organizationId: "org-1", type: "SALE", description: "x", amountCents: 100, userId: "u" }, ctx)).rejects.toThrow(/Abra o caixa/);

    const { cashSessionId } = await openLocalCash(executor, { organizationId: "org-1", openingAmountCents: 10_000, userId: "user-1" }, ctx);
    await expect(openLocalCash(executor, { organizationId: "org-1", openingAmountCents: 1, userId: "user-1" }, ctx)).rejects.toThrow(/Já existe caixa aberto/);
    expect(await getOpenLocalCashSession(executor, "org-1")).toMatchObject({ id: cashSessionId });

    await createLocalCashMovement(executor, { organizationId: "org-1", type: "SALE", description: "Venda balcão", amountCents: 2_500, userId: "user-1" }, ctx);
    await createLocalCashMovement(executor, { organizationId: "org-1", type: "WITHDRAWAL", description: "Sangria", amountCents: -1_000, userId: "user-1" }, ctx);
    await expect(createLocalCashMovement(executor, { organizationId: "org-1", type: "SALE", description: "zero", amountCents: 0, userId: "u" }, ctx)).rejects.toThrow(/Movimento inválido/);

    const closed = await closeLocalCash(executor, { organizationId: "org-1", closingCountedCents: 11_500, userId: "user-1" }, ctx);
    expect(closed).toMatchObject({ cashSessionId, expectedCents: 11_500, differenceCents: 0 });
    expect(await getOpenLocalCashSession(executor, "org-1")).toBeNull();
    await expect(createLocalCashMovement(executor, { organizationId: "org-1", type: "SALE", description: "late", amountCents: 1, userId: "u" }, ctx)).rejects.toThrow(/Abra o caixa/);

    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE event_type LIKE 'Cash%' ORDER BY created_at, rowid").all().map((r) => (r as { event_type: string }).event_type)).toEqual([
      "CashOpened", "CashMovementCreated", "CashMovementCreated", "CashClosed",
    ]);
    expect(db.prepare("SELECT action FROM audit_logs ORDER BY rowid").all().map((r) => (r as { action: string }).action)).toEqual(["cash.open", "cash.close"]);
  });
});
