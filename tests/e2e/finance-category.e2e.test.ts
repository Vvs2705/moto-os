/**
 * Teste real: uma despesa de comissão do mecânico (categoria COMISSAO) escrita no SQLite viaja pelo
 * push e chega ao Postgres com a categoria — provando o controle de saída do financeiro de ponta a ponta.
 */
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bindDeviceToOrganization, createLocalFinancialAccount, ensureDeviceId, initializeLocalDatabase, pushLocalOutbox,
  type LocalDbExecutor, type PendingOutboxEvent,
} from "../../packages/database-local/src";
import { makeNodeExecutor } from "../../packages/database-local/test/executor";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const prisma = new PrismaClient();
const transport = (token: string) => ({
  async push(events: PendingOutboxEvent[]) {
    const res = await fetch(`${BASE_URL}/api/v1/sync/push`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ events }),
    });
    if (!res.ok) throw new Error(`push ${res.status}: ${await res.text()}`);
    return (await res.json()).acks;
  },
});

describe("financeiro: comissão do mecânico chega ao Postgres com categoria (real)", () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), "caio-fin-")), "oficina.db");
  let token = "", organizationId = "", userId = "", deviceId = "", executor: LocalDbExecutor;

  beforeAll(async () => {
    const db = new DatabaseSync(dbPath);
    executor = makeNodeExecutor(db);
    await initializeLocalDatabase(executor);
    deviceId = await ensureDeviceId(executor);
    const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@caiomotos.local", password: "Admin123!", device: { id: deviceId, name: "FIN", platform: "windows", appVersion: "0.1.0" } }),
    });
    if (res.status !== 200) throw new Error(`login ${res.status}: ${await res.text()}`);
    const body = await res.json();
    token = body.token; organizationId = body.session.organizationId; userId = body.session.userId;
    await bindDeviceToOrganization(executor, { deviceId, organizationId, name: "FIN", platform: "windows", appVersion: "0.1.0" });
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it("saída de comissão (COMISSAO) sincroniza com a categoria", async () => {
    const { accountId } = await createLocalFinancialAccount(executor, {
      organizationId, type: "PAYABLE", description: "Comissão / mão de obra — João",
      amountCents: 15_000, dueDate: new Date().toISOString().slice(0, 10), userId, category: "COMISSAO",
    }, { deviceId });
    await pushLocalOutbox(executor, organizationId, transport(token), { now: new Date() });

    const acc = await prisma.financialAccount.findUnique({ where: { id: accountId } });
    expect(acc?.type).toBe("PAYABLE");
    expect(acc?.category).toBe("COMISSAO");
    expect(acc?.description).toMatch(/João/);
  });
});
