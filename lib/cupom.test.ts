import { beforeEach, describe, expect, it, vi } from "vitest";

const find = vi.fn(), create = vi.fn(), update = vi.fn(), deleteMany = vi.fn(), orgFind = vi.fn(), findMany = vi.fn(), putValor = vi.fn();
const fake = {
  couponRedemption: { findUnique: (...a: unknown[]) => find(...a), create: (...a: unknown[]) => create(...a), update: (...a: unknown[]) => update(...a), deleteMany: (...a: unknown[]) => deleteMany(...a), findMany: (...a: unknown[]) => findMany(...a) },
  organization: { findUnique: (...a: unknown[]) => orgFind(...a) },
  $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(fake),
};
vi.mock("@/lib/db", () => ({ db: fake }));
const hitRateLimit = vi.fn(async () => true);
vi.mock("./mercadopago", () => ({ mpConfigurado: () => true, atualizarValorPreapproval: (id: string, c: number) => putValor(id, c) }));
vi.mock("./rate-limit-db", () => ({ hitRateLimit: () => hitRateLimit() }));
process.env.COUPON_HMAC_KEY = "chave-de-teste-com-mais-de-32-caracteres!!";
const { descadastroValido, hashDocumento, linkDescadastro, oficinaElegivelAoCupom, reservarCupom, restaurarPrecoCheio } = await import("./cupom");

const DAY = 86_400_000;
const agora = new Date("2026-10-25T12:00:00Z");
beforeEach(() => { for (const m of [find, create, update, deleteMany, orgFind, findMany, putValor]) m.mockReset(); });

describe("impressão digital do documento", () => {
  it("é HMAC com chave: mesma entrada com ou sem pontuação, chave diferente muda tudo, nunca contém o número", () => {
    const h = hashDocumento("529.982.247-25");
    expect(h).toBe(hashDocumento("52998224725"));
    expect(h).not.toBe(hashDocumento("52998224725", "outra-chave-com-mais-de-32-caracteres!!"));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("52998224725");
  });
});

describe("reservarCupom", () => {
  it("documento inválido é recusado sem tocar no banco", async () => {
    await expect(reservarCupom("org-1", "123.456.789-00", agora)).rejects.toThrow("CPF ou CNPJ válido");
    expect(find).not.toHaveBeenCalled();
  });

  it("muitas tentativas na mesma oficina: bloqueia antes de consultar o banco", async () => {
    hitRateLimit.mockResolvedValueOnce(false);
    await expect(reservarCupom("org-1", "529.982.247-25", agora)).rejects.toThrow("Muitas tentativas");
    expect(find).not.toHaveBeenCalled();
  });

  it("documento novo: cria a reserva só com o hash (o número não vai para o banco)", async () => {
    find.mockResolvedValue(null);
    await reservarCupom("org-1", "529.982.247-25", agora);
    const data = create.mock.calls[0][0].data;
    expect(data).toEqual({ documentHash: hashDocumento("52998224725"), organizationId: "org-1", code: "VOLTA30", reservedAt: agora });
    expect(JSON.stringify(create.mock.calls)).not.toContain("52998224725");
  });

  it("documento que já usou o cupom é recusado, mesmo vindo de outra conta (oficina anonimizada)", async () => {
    find.mockResolvedValue({ organizationId: "org-antiga", confirmedAt: new Date(), reservedAt: new Date() });
    await expect(reservarCupom("org-nova", "52998224725", agora)).rejects.toThrow("não está disponível para este CPF/CNPJ");
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("reserva de outra conta há menos de 1 dia bloqueia; mais velha é assumida pela conta nova", async () => {
    find.mockResolvedValue({ organizationId: "org-2", confirmedAt: null, reservedAt: new Date(agora.getTime() - 3_600_000) });
    await expect(reservarCupom("org-1", "52998224725", agora)).rejects.toThrow("não está disponível para este CPF/CNPJ");

    find.mockResolvedValue({ organizationId: "org-2", confirmedAt: null, reservedAt: new Date(agora.getTime() - 2 * DAY) });
    await reservarCupom("org-1", "52998224725", agora);
    expect(update.mock.calls[0][0].data).toMatchObject({ organizationId: "org-1", reservedAt: agora });
  });
});

describe("oficinaElegivelAoCupom", () => {
  const fim = (dias: number) => new Date(agora.getTime() - dias * DAY);
  it("só teste vencido há 3 dias ou mais e sem pagamento aprovado", async () => {
    orgFind.mockResolvedValue({ subscriptionStatus: "TRIALING", trialEndsAt: fim(3), _count: { billingEvents: 0 } });
    expect(await oficinaElegivelAoCupom("org-1", agora)).toBe(true);
    orgFind.mockResolvedValue({ subscriptionStatus: "TRIALING", trialEndsAt: fim(2), _count: { billingEvents: 0 } });
    expect(await oficinaElegivelAoCupom("org-1", agora)).toBe(false);
    orgFind.mockResolvedValue({ subscriptionStatus: "TRIALING", trialEndsAt: fim(10), _count: { billingEvents: 1 } });
    expect(await oficinaElegivelAoCupom("org-1", agora)).toBe(false);
    orgFind.mockResolvedValue({ subscriptionStatus: "ACTIVE", trialEndsAt: fim(10), _count: { billingEvents: 0 } });
    expect(await oficinaElegivelAoCupom("org-1", agora)).toBe(false);
  });
});

describe("link de descadastro", () => {
  it("assinado por oficina: token de uma não serve para outra nem adulterado", () => {
    const t = new URL(linkDescadastro("https://app.test", "org-1")).searchParams.get("t")!;
    expect(descadastroValido("org-1", t)).toBe(true);
    expect(descadastroValido("org-2", t)).toBe(false);
    expect(descadastroValido("org-1", t.slice(0, -1) + (t.endsWith("A") ? "B" : "A"))).toBe(false);
    expect(descadastroValido("org-1", "curto")).toBe(false);
  });
});

describe("restaurarPrecoCheio (cron)", () => {
  it("tenta de novo o preço cheio dos cupons pagos; sucesso marca, falha fica para amanhã", async () => {
    findMany.mockResolvedValue([{ documentHash: "h1", organizationId: "org-1", preapprovalId: "pre-1" }, { documentHash: "h2", organizationId: "org-2", preapprovalId: "pre-2" }]);
    orgFind.mockResolvedValue({ plan: "OFICINA" });
    putValor.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("400"));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await restaurarPrecoCheio()).toEqual({ restaurados: 1, falhas: 1 });
    err.mockRestore();
    expect(putValor).toHaveBeenCalledWith("pre-1", 14900);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toMatchObject({ where: { documentHash: "h1" }, data: { fullPriceAt: expect.any(Date) } });
  });
});
