/**
 * Regressão do bug de 2026-08-23 (encontrado por uma corrida no smoke da UI):
 * quando o UPDATE otimista `WHERE version = ?` não casava, o RESTO do lote ainda commitava —
 * OS, reserva de peça, conta a receber e o evento de sync eram gravados com dados obsoletos
 * (e o evento errado chegava a ser sincronizado com o servidor).
 * O guard `_tx_guard` deve abortar a transação inteira nesse caso.
 */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase, type LocalDbExecutor } from "./bootstrap";
import { createLocalCustomer, updateLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalProduct } from "./products";
import { approveLocalQuote, createLocalQuote, getLocalQuote } from "./quotes";
import { createLocalStockMovement } from "./stock";
import { createLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, createLocalWorkOrder, getLocalWorkOrder } from "./work-orders";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "B", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const { customerId } = await createLocalCustomer(executor, { organizationId: "org-1", name: "Ana" }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: "org-1", customerId, brand: "H", model: "CG" }, ctx);
  const { productId } = await createLocalProduct(executor, { organizationId: "org-1", sku: "P1", name: "Peca", costCents: 1000, priceCents: 3500 }, ctx);
  return { db, executor, ctx, customerId, vehicleId, productId };
}

/** Faz a linha `table` pular de versão logo APÓS a operação ler o estado — simula a corrida real. */
function bumpVersionAfterRead(db: DatabaseSync, executor: LocalDbExecutor, table: string, id: string) {
  const original = executor.select.bind(executor);
  let done = false;
  executor.select = (async (sql: string, params?: unknown[]) => {
    const rows = await original(sql, params);
    if (!done && sql.includes(`FROM ${table}`)) {
      done = true;
      db.prepare(`UPDATE ${table} SET version = version + 3 WHERE id = ?`).run(id);
    }
    return rows;
  }) as typeof executor.select;
  return () => { executor.select = original as typeof executor.select; };
}

/** Mata a transação que contiver `marker` — simula a queda de energia no meio da gravação. */
function failTransactionContaining(executor: LocalDbExecutor, marker: string) {
  const original = executor.transaction!.bind(executor);
  executor.transaction = async (statements) => {
    if (statements.some((s) => s.sql.includes(marker))) throw new Error("queda de energia no meio da gravação");
    await original(statements);
  };
}

describe("guard de escrita otimista", () => {
  it("aborta a aprovação inteira do orçamento quando a versão muda por baixo", async () => {
    const { db, executor, ctx, customerId, vehicleId, productId } = await setup();
    const quote = await createLocalQuote(executor, { organizationId: "org-1", customerId, vehicleId, userId: "u", items: [{ type: "PART", description: "Peca", productId, quantityThousandths: 2_000, unitPriceCents: 3_500 }] }, ctx);

    const restore = bumpVersionAfterRead(db, executor, "quotes", quote.quoteId);
    await expect(approveLocalQuote(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, ctx)).rejects.toThrow();
    restore();

    // NADA pode ter sido gravado — este era exatamente o estado corrompido do bug
    expect((await getLocalQuote(executor, "org-1", quote.quoteId))!.status).toBe("DRAFT");
    expect(db.prepare("SELECT COUNT(*) AS n FROM work_orders").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM stock_reservations").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM financial_accounts").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE event_type = 'QuoteApproved'").get()).toEqual({ n: 0 });
  });

  it("aborta a transição de OS (update + histórico + evento) quando a versão está obsoleta", async () => {
    const { db, executor, ctx, customerId, vehicleId } = await setup();
    const { workOrderId } = await createLocalWorkOrder(executor, { organizationId: "org-1", customerId, vehicleId, entryKm: 1, userId: "u" }, ctx);

    const restore = bumpVersionAfterRead(db, executor, "work_orders", workOrderId);
    await expect(changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId, to: "DIAGNOSIS", userId: "u" }, ctx)).rejects.toThrow();
    restore();

    expect((await getLocalWorkOrder(executor, "org-1", workOrderId))!.status).toBe("OPEN");
    expect(db.prepare("SELECT COUNT(*) AS n FROM work_order_status_history WHERE work_order_id = ?").get(workOrderId)).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE event_type = 'WorkOrderStatusChanged'").get()).toEqual({ n: 0 });
  });

  it("não conclui a OS sem a baixa de estoque: falha no meio não deixa NADA gravado", async () => {
    const { db, executor, ctx, customerId, vehicleId, productId } = await setup();
    await createLocalStockMovement(executor, { organizationId: "org-1", productId, type: "PURCHASE", quantityThousandths: 10_000, unitCostCents: 1_000, userId: "u" }, ctx);
    const quote = await createLocalQuote(executor, { organizationId: "org-1", customerId, vehicleId, userId: "u", items: [{ type: "PART", description: "Peca", productId, quantityThousandths: 2_000, unitPriceCents: 3_500 }] }, ctx);
    const approval = await approveLocalQuote(executor, { organizationId: "org-1", quoteId: quote.quoteId, userId: "u", channel: "PRESENCIAL" }, ctx);
    for (const to of ["IN_PROGRESS", "QUALITY_CHECK"] as const) {
      await changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId: approval.workOrderId, to, userId: "u" }, ctx);
    }

    failTransactionContaining(executor, "INSERT INTO stock_movements");
    await expect(changeLocalWorkOrderStatus(executor, { organizationId: "org-1", workOrderId: approval.workOrderId, to: "COMPLETED", userId: "u" }, ctx)).rejects.toThrow();

    // OS COMPLETED sem movimento é peça cobrada do cliente e prateleira mentindo: ou tudo, ou nada.
    expect((await getLocalWorkOrder(executor, "org-1", approval.workOrderId))!.status).toBe("QUALITY_CHECK");
    expect(db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE type = 'WORK_ORDER_CONSUMPTION'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE event_type = 'StockMovementCreated' AND payload LIKE '%WORK_ORDER_CONSUMPTION%'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE event_type = 'WorkOrderStatusChanged' AND payload LIKE '%COMPLETED%'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM work_order_status_history WHERE work_order_id = ?").get(approval.workOrderId)).toEqual({ n: 3 });
    expect(db.prepare("SELECT active FROM stock_reservations").get()).toEqual({ active: 1 });
  });

  it("não grava linha nem evento quando o baseVersion do update está errado", async () => {
    const { db, executor, ctx, customerId } = await setup();

    await expect(updateLocalCustomer(executor, { organizationId: "org-1", customerId, baseVersion: 7, patch: { phone: "999" } }, ctx)).rejects.toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE event_type = 'CustomerUpdated'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT phone FROM customers WHERE id = ?").get(customerId)).toEqual({ phone: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM _tx_guard").get()).toEqual({ n: 0 });
  });
});
