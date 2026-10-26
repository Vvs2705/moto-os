import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Baixa de peça pela WEB em Postgres real (pendência da auditoria de 2026-10-23, app/actions.ts consumePart).
 * O saldo era somado fora da transação e sem lock: duas baixas simultâneas da última peça passavam e o
 * estoque ficava negativo. Mesmo esquema da suíte do sync: só roda com SYNC_TEST_DATABASE_URL (banco
 * descartável já com `prisma migrate deploy`, nunca o de produção).
 *   SYNC_TEST_DATABASE_URL=postgresql://postgres@localhost:5433/motoos_test npx vitest --run app/estoque-concorrencia
 */
const url = process.env.SYNC_TEST_DATABASE_URL;
const org = `org-${randomUUID()}`, userId = `user-${randomUUID()}`;

const real = vi.hoisted(() => ({ db: undefined as unknown as PrismaClient }));
vi.mock("@/lib/db", () => ({ get db() { return real.db; } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/media-storage", () => ({ mediaUrl: vi.fn(), saveMedia: vi.fn(), storedFileName: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/billing", () => ({ assertWritable: vi.fn(async () => undefined) }));
vi.mock("@/lib/session", () => ({ requireSession: async () => ({ userId, organizationId: org, role: "OWNER", name: "Dona" }), assertPermission: () => {} }));

const { consumePart, addStock } = await import("./actions");
const { userErrorMessage } = await import("@/packages/domain/src");

describe.skipIf(!url)("baixa de estoque pela web em Postgres real", () => {
  let db: PrismaClient;
  const form = (v: Record<string, string>) => { const fd = new FormData(); for (const [k, x] of Object.entries(v)) fd.set(k, x); return fd; };
  const saldo = async (productId: string) => Number((await db.stockMovement.aggregate({ _sum: { quantity: true }, where: { productId } }))._sum.quantity);
  const motivo = (e: unknown) => userErrorMessage((e as { digest?: string })?.digest) ?? String(e);
  const motivos = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "rejected").map((x) => motivo((x as PromiseRejectedResult).reason));

  beforeAll(async () => {
    db = real.db = new PrismaClient({ datasourceUrl: url });
    await db.organization.create({ data: { id: org, name: "Oficina de teste" } });
    await db.user.create({ data: { id: userId, name: "Teste", email: `${userId}@teste.invalid`, passwordHash: "!" } });
  });
  afterAll(async () => {
    await db?.organization.delete({ where: { id: org } }).catch(() => undefined);
    await db?.user.delete({ where: { id: userId } }).catch(() => undefined);
    await db?.$disconnect();
  });

  async function product(stock: number) {
    const p = await db.product.create({ data: { organizationId: org, sku: randomUUID(), name: "Peça", cost: "10.00", price: "25.00" } });
    await db.stockMovement.create({ data: { organizationId: org, productId: p.id, type: "PURCHASE", quantity: stock.toFixed(3), unitCost: "10.00", userId } });
    return p.id;
  }
  async function workOrder(status: "IN_PROGRESS" | "DELIVERED" = "IN_PROGRESS") {
    const c = await db.customer.create({ data: { organizationId: org, name: "Cliente" } });
    const v = await db.vehicle.create({ data: { organizationId: org, customerId: c.id, brand: "Honda", model: "CG 160" } });
    return (await db.workOrder.create({ data: { organizationId: org, customerId: c.id, vehicleId: v.id, number: `OS-${randomUUID().slice(0, 6)}`, entryKm: 0, status } })).id;
  }

  it("duas baixas simultâneas da última peça: só uma passa e o saldo não fica negativo", async () => {
    const productId = await product(1);
    const [a, b] = [await workOrder(), await workOrder()];
    for (let round = 0; round < 5; round++) {
      if (round > 0) await db.stockMovement.create({ data: { organizationId: org, productId, type: "PURCHASE", quantity: "1.000", unitCost: "10.00", userId } });
      const r = await Promise.allSettled([consumePart(form({ workOrderId: a, productId, quantity: "1" })), consumePart(form({ workOrderId: b, productId, quantity: "1" }))]);
      // a guarda agora é a do handler do sync (a web passa pelo mesmo applySyncEvent do desktop)
      expect(motivos(r)).toEqual(["Estoque insuficiente: o movimento deixaria o saldo negativo."]);
      expect(await saldo(productId)).toBe(0);
    }
  }, 30_000);

  it("ajuste negativo concorrente com baixa na OS também respeita o saldo", async () => {
    const productId = await product(1);
    const wo = await workOrder();
    const r = await Promise.allSettled([consumePart(form({ workOrderId: wo, productId, quantity: "1" })), addStock(form({ productId, quantity: "-1" }))]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await saldo(productId)).toBe(0);
  });

  it("OS fora de execução não aceita consumo, e entrada de estoque nunca é barrada", async () => {
    const productId = await product(5);
    await expect(consumePart(form({ workOrderId: await workOrder("DELIVERED"), productId, quantity: "1" }))).rejects.toSatisfy((e) => /não aceita consumo/.test(motivo(e)));
    await addStock(form({ productId, quantity: "2" }));
    expect(await saldo(productId)).toBe(7);
  });
});
