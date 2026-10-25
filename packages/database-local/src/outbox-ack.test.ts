/**
 * O ACK do push confirma a linha do evento E tudo que aquele evento escreveu. O mapa era manual e
 * incompleto: part_sales, part_sale_items, quote_items, work_order_items e work_order_status_history
 * ficavam com sync_status = 'PENDING' para sempre. Não é perda de dado (o outbox é a fonte do push),
 * mas todo badge por linha mente e quem escrever "reenviar o que está pendente" olhando sync_status
 * duplica tudo. Este teste exercita TODO evento que o desktop emite e cobra que, depois do ACK, não
 * sobre nenhuma linha PENDING em nenhuma tabela.
 */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { syncEventTypes } from "../../sync/src";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { closeLocalCash, createLocalCashMovement, openLocalCash } from "./cash";
import { createLocalChecklistEntry } from "./checklists";
import { anonymizeLocalCustomer, createLocalCustomer, updateLocalCustomer } from "./customers";
import { bindDeviceToOrganization } from "./devices";
import { createLocalFinancialAccount, receiveLocalPayment, reverseLocalPayment } from "./finance";
import { registerLocalMedia } from "./media";
import { pushLocalOutbox, type SyncPushTransport } from "./outbox";
import { createLocalProduct, updateLocalProduct } from "./products";
import { addLocalQuoteVersion, approveLocalQuote, createLocalQuote } from "./quotes";
import { createLocalPartSale } from "./sales";
import { createLocalStockMovement, reserveLocalStock } from "./stock";
import { createLocalVehicle, updateLocalVehicle } from "./vehicles";
import { changeLocalWorkOrderStatus, createLocalWorkOrder, getLocalWorkOrder, reopenLocalWorkOrder, updateLocalWorkOrderNotes } from "./work-orders";

// Vocabulário reservado, sem emissor hoje. Ao passar a emitir, saia daqui e entre no cenário abaixo.
const naoEmitidosPeloDesktop = ["QuoteRejected", "AuditEventCreated"];

// audit_logs tem sync_status por causa do molde de tabela-evento, mas auditoria nunca sobe (nenhum
// AuditEventCreated é emitido) — é a única tabela que fica PENDING por definição.
const naoSincronizam = ["audit_logs"];

const ORG = "org-1";

async function oficinaCompleta() {
  const db = new DatabaseSync(":memory:");
  const executor = makeNodeExecutor(db);
  await initializeLocalDatabase(executor);
  const deviceId = await ensureDeviceId(executor);
  await bindDeviceToOrganization(executor, { deviceId, organizationId: ORG, name: "Balcao", platform: "windows", appVersion: "0.1.0" });
  const ctx = { deviceId };
  const userId = "u";

  const { customerId } = await createLocalCustomer(executor, { organizationId: ORG, name: "Ana" }, ctx);
  await updateLocalCustomer(executor, { organizationId: ORG, customerId, baseVersion: 1, patch: { phone: "11999998888" } }, ctx);
  const { vehicleId } = await createLocalVehicle(executor, { organizationId: ORG, customerId, brand: "Honda", model: "CG" }, ctx);
  await updateLocalVehicle(executor, { organizationId: ORG, vehicleId, baseVersion: 1, patch: { color: "Preta" } }, ctx);
  const { productId } = await createLocalProduct(executor, { organizationId: ORG, sku: "OLEO", name: "Oleo", costCents: 1_800, priceCents: 3_500 }, ctx);
  await updateLocalProduct(executor, { organizationId: ORG, productId, baseVersion: 1, patch: { priceCents: 3_900 } }, ctx);
  await createLocalStockMovement(executor, { organizationId: ORG, productId, type: "PURCHASE", quantityThousandths: 20_000, unitCostCents: 1_800, userId }, ctx);

  const item = { type: "PART" as const, description: "Oleo", productId, quantityThousandths: 2_000, unitPriceCents: 3_900 };
  const { quoteId } = await createLocalQuote(executor, { organizationId: ORG, customerId, vehicleId, userId, items: [item] }, ctx);
  await addLocalQuoteVersion(executor, { organizationId: ORG, quoteId, userId, items: [item, { type: "SERVICE", description: "Troca", quantityThousandths: 1_000, unitPriceCents: 5_000 }] }, ctx);
  const approval = await approveLocalQuote(executor, { organizationId: ORG, quoteId, userId, channel: "PRESENCIAL" }, ctx);

  await createLocalChecklistEntry(executor, { organizationId: ORG, workOrderId: approval.workOrderId, userId, payload: { farol: "ok" } }, ctx);
  await changeLocalWorkOrderStatus(executor, { organizationId: ORG, workOrderId: approval.workOrderId, to: "IN_PROGRESS", userId }, ctx);
  const beforeNotes = await getLocalWorkOrder(executor, ORG, approval.workOrderId);
  await updateLocalWorkOrderNotes(executor, { organizationId: ORG, workOrderId: approval.workOrderId, baseVersion: beforeNotes!.version, userId, mechanicNotes: "Folga no rolamento", mechanicName: "Caio" }, ctx);
  for (const to of ["QUALITY_CHECK", "COMPLETED"] as const) {
    await changeLocalWorkOrderStatus(executor, { organizationId: ORG, workOrderId: approval.workOrderId, to, userId }, ctx);
  }
  await reopenLocalWorkOrder(executor, { organizationId: ORG, workOrderId: approval.workOrderId, userId, reason: "Cliente voltou com ruído" }, ctx);

  await createLocalWorkOrder(executor, { organizationId: ORG, customerId, vehicleId, entryKm: 100, userId }, ctx);
  await reserveLocalStock(executor, { organizationId: ORG, productId, quoteId, quantityThousandths: 1_000 }, ctx);
  await createLocalPartSale(executor, { organizationId: ORG, userId, paymentMethod: "PIX", items: [{ productId, quantityThousandths: 1_000, unitPriceCents: 3_900 }] }, ctx);

  const conta = await createLocalFinancialAccount(executor, { organizationId: ORG, type: "PAYABLE", description: "Fornecedor", amountCents: 5_000, dueDate: "2026-09-01", userId }, ctx);
  const pagamento = await receiveLocalPayment(executor, { organizationId: ORG, accountId: conta.accountId, amountCents: 5_000, method: "PIX", userId }, ctx);
  await reverseLocalPayment(executor, { organizationId: ORG, paymentId: pagamento.paymentId, userId }, ctx);

  await openLocalCash(executor, { organizationId: ORG, openingAmountCents: 10_000, userId }, ctx);
  await createLocalCashMovement(executor, { organizationId: ORG, type: "RECEIPT", description: "Recebimento", amountCents: 3_900, userId }, ctx);
  await closeLocalCash(executor, { organizationId: ORG, closingCountedCents: 13_900, userId }, ctx);

  const outro = await createLocalCustomer(executor, { organizationId: ORG, name: "Bruno", document: "12345678909" }, ctx);
  await createLocalVehicle(executor, { organizationId: ORG, customerId: outro.customerId, brand: "Yamaha", model: "Fazer", plate: "ABC1D23" }, ctx);
  await anonymizeLocalCustomer(executor, { organizationId: ORG, customerId: outro.customerId }, ctx);

  await registerLocalMedia(executor, { organizationId: ORG, entityType: "WorkOrder", entityId: approval.workOrderId, category: "ENTRADA", localPath: "files/foto.jpg", mimeType: "image/jpeg", originalName: "foto.jpg", sizeBytes: 10, userId }, ctx);

  return { db, executor };
}

describe("confirmação de linhas no ACK do push", () => {
  it("o cenário cobre todo evento que o desktop emite", async () => {
    const { db } = await oficinaCompleta();
    const emitidos = new Set((db.prepare("SELECT DISTINCT event_type FROM sync_outbox").all() as { event_type: string }[]).map((r) => r.event_type));
    expect(syncEventTypes.filter((t) => !emitidos.has(t) && !naoEmitidosPeloDesktop.includes(t))).toEqual([]);
  });

  it("depois do ACK nenhuma linha de nenhuma tabela continua PENDING", async () => {
    const { db, executor } = await oficinaCompleta();
    const transport: SyncPushTransport = { async push(events) { return events.map((e) => ({ id: e.id, status: "ACK" as const })); } };

    const result = await pushLocalOutbox(executor, ORG, transport, { now: new Date("2026-08-24T12:00:00.000Z"), limit: 500 });
    expect(result.rejected).toBe(0);
    expect(result.acked).toBe(result.pushed);

    const tabelas = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    const pendentes: string[] = [];
    let conferidas = 0;
    for (const tabela of tabelas) {
      if (naoSincronizam.includes(tabela)) continue;
      const colunas = (db.prepare(`PRAGMA table_info(${tabela})`).all() as { name: string }[]).map((c) => c.name);
      if (!colunas.includes("sync_status")) continue;
      const { total, pending } = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN sync_status <> 'SYNCED' THEN 1 ELSE 0 END) AS pending FROM ${tabela}`).get() as { total: number; pending: number };
      if (total > 0) conferidas += 1;
      if (pending > 0) pendentes.push(`${tabela} (${pending} de ${total})`);
    }

    expect(pendentes).toEqual([]);
    expect(conferidas).toBeGreaterThan(10); // o cenário encheu mesmo as tabelas
  });
});
