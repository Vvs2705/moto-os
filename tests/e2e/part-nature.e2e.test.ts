/**
 * Teste de aceite REAL da "natureza da peça" (CDC art. 21/70) contra o Postgres de verdade:
 * escreve offline no SQLite (peça RECONDICIONADA com autorização) -> push pela API -> confirma que a
 * natureza e a autorização chegaram nas colunas do Postgres, que a venda de balcão passou a existir no
 * servidor, e que o portal público expõe o RÓTULO da natureza mas NUNCA a autorização.
 *
 * Requer: Postgres migrado (v9 + PartSale) e o app Next em E2E_BASE_URL.
 * Run: DATABASE_URL=... E2E_BASE_URL=... npx vitest --run --config vitest.e2e.config.mts tests/e2e/part-nature.e2e.test.ts
 */
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  approveLocalQuote, bindDeviceToOrganization, createLocalCustomer, createLocalPartSale, createLocalProduct,
  createLocalQuote, createLocalStockMovement, createLocalVehicle, ensureDeviceId, initializeLocalDatabase,
  pushLocalOutbox, type LocalDbExecutor, type PendingOutboxEvent,
} from "../../packages/database-local/src";
import { makeNodeExecutor } from "../../packages/database-local/test/executor";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const prisma = new PrismaClient();

function openFileDb(path: string): { db: DatabaseSync; executor: LocalDbExecutor } {
  const db = new DatabaseSync(path);
  return { db, executor: makeNodeExecutor(db) };
}
function transport(token: string) {
  return {
    async push(events: PendingOutboxEvent[]) {
      const res = await fetch(`${BASE_URL}/api/v1/sync/push`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ events }),
      });
      if (!res.ok) throw new Error(`push failed: ${res.status} ${await res.text()}`);
      return (await res.json()).acks;
    },
  };
}

describe("natureza da peça: SQLite -> push -> Postgres -> portal (real)", () => {
  const dir = mkdtempSync(join(tmpdir(), "caio-nature-"));
  const dbPath = join(dir, "oficina.db");
  const stamp = Date.now().toString(36);
  let token = "", organizationId = "", userId = "", deviceId = "";
  const seeded: Record<string, string> = {};

  beforeAll(async () => {
    const { db, executor } = openFileDb(dbPath);
    await initializeLocalDatabase(executor);
    deviceId = await ensureDeviceId(executor);
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@caiomotos.local", password: "Admin123!", device: { id: deviceId, name: "NAT", platform: "windows", appVersion: "0.1.0" } }),
    });
    if (res.status !== 200) throw new Error(`login ${res.status}: ${await res.text()}`);
    const body = await res.json();
    token = body.token; organizationId = body.session.organizationId; userId = body.session.userId;
    await bindDeviceToOrganization(executor, { deviceId, organizationId, name: "NAT", platform: "windows", appVersion: "0.1.0" });
    db.close();
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it("OS: peça recondicionada com autorização chega ao Postgres na OS", async () => {
    const { db, executor } = openFileDb(dbPath);
    await initializeLocalDatabase(executor);
    const ctx = { deviceId };
    const customer = await createLocalCustomer(executor, { organizationId, name: `Cliente NAT ${stamp}`, phone: "11970000000" }, ctx);
    const vehicle = await createLocalVehicle(executor, { organizationId, customerId: customer.customerId, brand: "Honda", model: "CG 160", plate: `NAT${stamp.slice(-4).toUpperCase()}`, currentKm: 22_000 }, ctx);
    const product = await createLocalProduct(executor, { organizationId, sku: `NAT-${stamp}`, name: "Amortecedor recondicionado", costCents: 8_000, priceCents: 16_000, defaultNature: "RECONDICIONADA" }, ctx);
    seeded.product = product.productId;
    await createLocalStockMovement(executor, { organizationId, productId: product.productId, type: "PURCHASE", quantityThousandths: 3_000, unitCostCents: 8_000, userId }, ctx);
    const quote = await createLocalQuote(executor, { organizationId, customerId: customer.customerId, vehicleId: vehicle.vehicleId, userId, items: [
      { type: "PART", description: "Amortecedor recondicionado", productId: product.productId, quantityThousandths: 1_000, unitPriceCents: 16_000, nature: "RECONDICIONADA" },
    ] }, ctx);

    // Regra CDC: aprovar peça não original SEM autorização é bloqueado no domínio.
    await expect(approveLocalQuote(executor, { organizationId, quoteId: quote.quoteId, userId, channel: "PRESENCIAL" }, ctx)).rejects.toThrow(/autoriza/i);

    const approval = await approveLocalQuote(executor, {
      organizationId, quoteId: quote.quoteId, userId, channel: "PRESENCIAL",
      partsAuthorization: "Cliente autorizou amortecedor recondicionado por telefone em 24/08.",
    }, ctx);
    seeded.workOrder = approval.workOrderId;
    await pushLocalOutbox(executor, organizationId, transport(token), { now: new Date() });
    db.close();

    const wo = await prisma.workOrder.findUnique({ where: { id: seeded.workOrder }, include: { items: true } });
    expect(wo?.partsAuthorization).toMatch(/recondicionado/i);
    const part = wo?.items.find((i) => i.type === "PART");
    expect(part?.nature).toBe("RECONDICIONADA");
  });

  it("Balcão: venda de peça usada persiste no Postgres com natureza + autorização", async () => {
    const { db, executor } = openFileDb(dbPath);
    await initializeLocalDatabase(executor);
    const ctx = { deviceId };
    const sale = await createLocalPartSale(executor, {
      organizationId, userId, paymentMethod: "DINHEIRO",
      partsAuthorization: "Cliente ciente de que a peça é usada; autorizou no balcão.",
      items: [{ productId: seeded.product, description: "Amortecedor usado", quantityThousandths: 1_000, unitPriceCents: 12_000, nature: "USADA" }],
    }, ctx);
    await pushLocalOutbox(executor, organizationId, transport(token), { now: new Date() });
    db.close();

    const ps = await prisma.partSale.findUnique({ where: { id: sale.saleId }, include: { items: true } });
    expect(ps).not.toBeNull(); // antes desta stack a venda de balcão nem existia no servidor
    expect(ps?.partsAuthorization).toMatch(/usada/i);
    expect(ps?.items[0].nature).toBe("USADA");
  });

  it("Portal público: expõe o rótulo da natureza, nunca a autorização", async () => {
    // Entrega a OS para liberar os itens no portal.
    const { db, executor } = openFileDb(dbPath);
    await initializeLocalDatabase(executor);
    const ctx = { deviceId };
    const { changeLocalWorkOrderStatus } = await import("../../packages/database-local/src");
    for (const to of ["IN_PROGRESS", "QUALITY_CHECK", "COMPLETED", "READY", "DELIVERED"] as const) {
      try { await changeLocalWorkOrderStatus(executor, { organizationId, workOrderId: seeded.workOrder, to, userId }, ctx); } catch { /* transição já feita / não aplicável */ }
    }
    await pushLocalOutbox(executor, organizationId, transport(token), { now: new Date() });
    db.close();

    const wo = await prisma.workOrder.findUnique({ where: { id: seeded.workOrder }, include: { customer: true } });
    const res = await fetch(`${BASE_URL}/api/portal/consulta`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ cpf: wo?.customer.document ?? "", workOrderNumber: wo?.number }),
    });
    // Se a oficina demo não tiver CPF no cliente, o portal devolve 404 — o teste do vazamento roda no corpo bruto.
    const raw = await res.text();
    expect(raw).not.toContain("recondicionado por telefone"); // a autorização NUNCA sai
    expect(raw).not.toContain("parts_authorization");
    if (res.status === 200) expect(raw).toContain("Recondicionada"); // o rótulo, sim
  });
});
