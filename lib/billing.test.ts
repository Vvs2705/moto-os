import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Prisma fake mínimo: só o que billing.ts e audit.ts tocam.
const billingEventCreate = vi.fn();
const orgFind = vi.fn();
const orgUpdate = vi.fn();
const auditCreate = vi.fn();
const fake = {
  billingEvent: { create: (...a: unknown[]) => billingEventCreate(...a) },
  organization: { findUniqueOrThrow: (...a: unknown[]) => orgFind(...a), update: (...a: unknown[]) => orgUpdate(...a) },
  auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
  $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(fake),
};
vi.mock("@/lib/db", () => ({ db: fake }));

const { aplicarEventoCobranca, assertWritable } = await import("./billing");

const D = 86_400_000;
const org = (over: Partial<Record<string, unknown>> = {}) => ({
  id: "org-1", plan: "ESSENCIAL", subscriptionStatus: "TRIALING", trialEndsAt: null, currentPeriodEnd: null, canceledAt: null,
  purgeAfter: null, mpPreapprovalId: null, mpPayerEmail: null, billingCycle: null, ...over,
});
const updateData = () => orgUpdate.mock.calls[0][0].data;

beforeEach(() => { billingEventCreate.mockReset().mockResolvedValue({}); orgFind.mockReset(); orgUpdate.mockReset().mockResolvedValue({}); auditCreate.mockReset().mockResolvedValue({}); });

describe("aplicarEventoCobranca", () => {
  it("pagamento mensal aprovado ativa e marca fim do período em +1 mês", async () => {
    orgFind.mockResolvedValue(org());
    const paidAt = new Date("2026-09-04T12:00:00Z");
    const r = await aplicarEventoCobranca({ externalId: "payment:1:approved", type: "payment", status: "approved", organizationId: "org-1", amountCents: 9500, paidAt, plan: "ESSENCIAL", billingCycle: "MENSAL" });
    expect(r.duplicado).toBe(false);
    const d = updateData();
    expect(d.subscriptionStatus).toBe("ACTIVE");
    expect(d.currentPeriodEnd.toISOString()).toBe("2026-10-04T12:00:00.000Z");
    expect(d.billingCycle).toBe("MENSAL");
    expect(d.purgeAfter).toBeNull();
    expect(auditCreate.mock.calls[0][0].data.action).toBe("billing.payment");
  });

  it("anual: +12 meses e nunca encurta um período já pago", async () => {
    const futuro = new Date("2028-01-01T00:00:00Z");
    orgFind.mockResolvedValue(org({ subscriptionStatus: "ACTIVE", currentPeriodEnd: futuro }));
    await aplicarEventoCobranca({ externalId: "payment:2:approved", type: "payment", status: "approved", organizationId: "org-1", amountCents: 95000, paidAt: new Date("2026-09-04T12:00:00Z"), plan: "ESSENCIAL", billingCycle: "ANUAL" });
    expect(updateData().currentPeriodEnd).toEqual(futuro);

    orgUpdate.mockClear();
    orgFind.mockResolvedValue(org());
    await aplicarEventoCobranca({ externalId: "payment:3:approved", type: "payment", status: "approved", organizationId: "org-1", amountCents: 95000, paidAt: new Date("2026-09-04T12:00:00Z"), plan: "OFICINA", billingCycle: "ANUAL" });
    expect(updateData().currentPeriodEnd.toISOString()).toBe("2027-09-04T12:00:00.000Z");
    expect(updateData().plan).toBe("OFICINA");
  });

  it("externalId repetido (P2002) é ignorado sem mexer na organização", async () => {
    billingEventCreate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "t" }));
    const r = await aplicarEventoCobranca({ externalId: "payment:1:approved", type: "payment", status: "approved", organizationId: "org-1" });
    expect(r.duplicado).toBe(true);
    expect(orgUpdate).not.toHaveBeenCalled();
  });

  it("preapproval cancelada: CANCELED com purgeAfter = agora + 90 dias", async () => {
    orgFind.mockResolvedValue(org({ subscriptionStatus: "ACTIVE" }));
    const antes = Date.now();
    await aplicarEventoCobranca({ externalId: "preapproval:abc:cancelled", type: "preapproval", status: "cancelled", organizationId: "org-1" });
    const d = updateData();
    expect(d.subscriptionStatus).toBe("CANCELED");
    expect(d.purgeAfter.getTime() - d.canceledAt.getTime()).toBe(90 * D);
    expect(d.canceledAt.getTime()).toBeGreaterThanOrEqual(antes);
  });

  it("pagamento recusado durante o teste não altera nada (só registra)", async () => {
    orgFind.mockResolvedValue(org());
    await aplicarEventoCobranca({ externalId: "payment:9:rejected", type: "payment", status: "rejected", organizationId: "org-1" });
    expect(orgUpdate).not.toHaveBeenCalled();
    expect(billingEventCreate).toHaveBeenCalledTimes(1);
  });

  it("chargeback encerra o período pago agora e vira PAST_DUE", async () => {
    const futuro = new Date(Date.now() + 200 * D);
    orgFind.mockResolvedValue(org({ subscriptionStatus: "ACTIVE", currentPeriodEnd: futuro }));
    await aplicarEventoCobranca({ externalId: "payment:7:charged_back", type: "payment", status: "charged_back", organizationId: "org-1" });
    const d = updateData();
    expect(d.subscriptionStatus).toBe("PAST_DUE");
    expect(d.currentPeriodEnd.getTime()).toBeLessThan(futuro.getTime());
  });
});

describe("assertWritable", () => {
  it("bloqueia cancelada e libera ativa", async () => {
    orgFind.mockResolvedValue(org({ subscriptionStatus: "CANCELED" }));
    await expect(assertWritable("org-1")).rejects.toThrow(/somente leitura/);
    orgFind.mockResolvedValue(org({ subscriptionStatus: "ACTIVE", currentPeriodEnd: new Date(Date.now() + 10 * D) }));
    await expect(assertWritable("org-1")).resolves.toBeUndefined();
  });
});
