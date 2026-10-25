import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Rota do webhook do MP de ponta a ponta: assinatura real (HMAC), billing real, só o MP e o Prisma falsos.
const couponFindFirst = vi.fn(), couponUpdate = vi.fn(), atualizarValorPreapproval = vi.fn();
const billingEventCreate = vi.fn(), orgFindUnique = vi.fn(), orgFindFirst = vi.fn(), orgFindOrThrow = vi.fn(), orgUpdate = vi.fn(), auditCreate = vi.fn();
const fake = {
  billingEvent: { create: (...a: unknown[]) => billingEventCreate(...a) },
  organization: { findUnique: (...a: unknown[]) => orgFindUnique(...a), findFirst: (...a: unknown[]) => orgFindFirst(...a), findUniqueOrThrow: (...a: unknown[]) => orgFindOrThrow(...a), update: (...a: unknown[]) => orgUpdate(...a) },
  auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
  couponRedemption: { findFirst: (...a: unknown[]) => couponFindFirst(...a), update: (...a: unknown[]) => couponUpdate(...a) },
  $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(fake),
};
vi.mock("@/lib/db", () => ({ db: fake }));
const obterPagamento = vi.fn(), obterPreapproval = vi.fn();
vi.mock("@/lib/mercadopago", async (orig) => ({ ...(await orig<typeof import("@/lib/mercadopago")>()), mpConfigurado: () => true, obterPagamento: (id: string) => obterPagamento(id), obterPreapproval: (id: string) => obterPreapproval(id), atualizarValorPreapproval: (id: string, c: number) => atualizarValorPreapproval(id, c) }));

const SECRET = "segredo-de-teste";
process.env.MERCADO_PAGO_WEBHOOK_SECRET = SECRET;
const { POST } = await import("./route");

function webhook(dataId: string, type = "payment", opts: { ts?: number; secret?: string } = {}) {
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", opts.secret ?? SECRET).update(`id:${dataId};request-id:req-1;ts:${ts};`).digest("hex");
  return POST(new Request(`https://moto-os.test/api/billing/webhook?data.id=${dataId}&type=${type}`, {
    method: "POST", headers: { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": "req-1", "content-type": "application/json" }, body: JSON.stringify({ type, data: { id: dataId } }),
  }));
}
const pagamento = (over: Record<string, unknown> = {}) => ({
  id: 123, status: "approved", transaction_amount: 149, currency_id: "BRL", external_reference: "org-1", date_approved: "2026-10-01T12:00:00Z", date_created: "2026-10-01T11:59:00Z",
  payer: { email: "pagador@exemplo.com", identification: { type: "CPF", number: "12345678909" } }, ...over,
});
const org = { id: "org-1", plan: "ESSENCIAL", subscriptionStatus: "TRIALING", trialEndsAt: null, currentPeriodEnd: null, canceledAt: null, purgeAfter: null, mpPreapprovalId: null, mpPayerEmail: null, billingCycle: null };

beforeEach(() => {
  for (const m of [billingEventCreate, orgFindUnique, orgFindFirst, orgFindOrThrow, orgUpdate, auditCreate, obterPagamento, obterPreapproval, couponFindFirst, couponUpdate, atualizarValorPreapproval]) m.mockReset();
  couponFindFirst.mockResolvedValue(null); couponUpdate.mockResolvedValue({}); atualizarValorPreapproval.mockResolvedValue({});
  billingEventCreate.mockResolvedValue({}); orgUpdate.mockResolvedValue({}); auditCreate.mockResolvedValue({});
  orgFindUnique.mockResolvedValue({ id: "org-1" }); orgFindOrThrow.mockResolvedValue(org);
});

describe("POST /api/billing/webhook", () => {
  it("assinatura inválida, de outro segredo ou velha (replay) → 401 sem consultar o MP", async () => {
    expect((await webhook("123", "payment", { secret: "outro" })).status).toBe(401);
    expect((await webhook("123", "payment", { ts: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
    expect(obterPagamento).not.toHaveBeenCalled();
  });

  it("pagamento aprovado com valor de plano ativa a assinatura no plano pago", async () => {
    obterPagamento.mockResolvedValue(pagamento());
    const res = await webhook("123");
    expect(res.status).toBe(200);
    expect(orgUpdate.mock.calls[0][0].data).toMatchObject({ subscriptionStatus: "ACTIVE", plan: "OFICINA", billingCycle: "MENSAL" });
  });

  it("valor fora da tabela de planos: grava o evento, audita e NÃO libera acesso (achado MÉDIO 3)", async () => {
    obterPagamento.mockResolvedValue(pagamento({ transaction_amount: 1 }));
    const res = await webhook("123");
    expect(res.status).toBe(200);
    expect(billingEventCreate).toHaveBeenCalledOnce();
    expect(orgUpdate).not.toHaveBeenCalled();
    expect(auditCreate.mock.calls[0][0].data).toMatchObject({ action: "billing.payment.valor_divergente" });
  });

  it("moeda diferente de BRL com o valor de um plano também não libera", async () => {
    obterPagamento.mockResolvedValue(pagamento({ currency_id: "USD" }));
    await webhook("123");
    expect(orgUpdate).not.toHaveBeenCalled();
  });

  it("o JSON guardado do pagamento não leva e-mail nem documento do pagador (LGPD)", async () => {
    obterPagamento.mockResolvedValue(pagamento());
    await webhook("123");
    const raw = JSON.stringify(billingEventCreate.mock.calls[0][0].data.raw);
    expect(raw).not.toContain("pagador@exemplo.com");
    expect(raw).not.toContain("12345678909");
    expect(billingEventCreate.mock.calls[0][0].data.raw).toMatchObject({ id: 123, status: "approved", transaction_amount: 149, currency_id: "BRL" });
  });

  it("organização desconhecida → 400; falha no MP → 502 com mensagem fixa (sem caminho da API)", async () => {
    obterPagamento.mockResolvedValue(pagamento({ external_reference: "nao-existe" }));
    orgFindUnique.mockResolvedValue(null);
    expect((await webhook("123")).status).toBe(400);

    obterPagamento.mockRejectedValue(new Error("Mercado Pago respondeu 500 em /v1/payments/123."));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await webhook("123");
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Erro ao processar." });
    err.mockRestore();
  });

  describe("primeira mensalidade com o cupom de volta (30%)", () => {
    const comCupom = () => pagamento({ transaction_amount: 104.3 }); // Oficina: 149 × 0,7

    it("com reserva: libera o plano, volta a assinatura ao preço cheio e marca o cupom como usado", async () => {
      orgFindUnique.mockResolvedValue({ id: "org-1", mpPreapprovalId: "pre-1" });
      couponFindFirst.mockResolvedValue({ documentHash: "h1", confirmedAt: null });
      obterPagamento.mockResolvedValue(comCupom());
      expect((await webhook("123")).status).toBe(200);
      expect(atualizarValorPreapproval).toHaveBeenCalledWith("pre-1", 14900);
      expect(orgUpdate.mock.calls[0][0].data).toMatchObject({ subscriptionStatus: "ACTIVE", plan: "OFICINA", billingCycle: "MENSAL" });
      expect(couponUpdate).toHaveBeenCalledWith({ where: { documentHash: "h1" }, data: { confirmedAt: new Date("2026-10-01T12:00:00Z") } });
    });

    it("sem reserva da oficina: valor divergente, nada muda (ninguém inventa desconto)", async () => {
      orgFindUnique.mockResolvedValue({ id: "org-1", mpPreapprovalId: "pre-1" });
      obterPagamento.mockResolvedValue(comCupom());
      await webhook("123");
      expect(orgUpdate).not.toHaveBeenCalled();
      expect(atualizarValorPreapproval).not.toHaveBeenCalled();
      expect(auditCreate.mock.calls[0][0].data).toMatchObject({ action: "billing.payment.valor_divergente" });
    });

    it("MP recusa voltar ao preço cheio: quem pagou não fica sem acesso e a falha é auditada", async () => {
      orgFindUnique.mockResolvedValue({ id: "org-1", mpPreapprovalId: "pre-1" });
      couponFindFirst.mockResolvedValue({ documentHash: "h1", confirmedAt: null });
      atualizarValorPreapproval.mockRejectedValue(new Error("Mercado Pago respondeu 400"));
      const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
      obterPagamento.mockResolvedValue(comCupom());
      expect((await webhook("123")).status).toBe(200);
      err.mockRestore();
      expect(orgUpdate.mock.calls[0][0].data).toMatchObject({ subscriptionStatus: "ACTIVE", plan: "OFICINA" });
      expect(auditCreate.mock.calls.map((c) => c[0].data.action)).toContain("billing.cupom.falha_preco_cheio");
    });

    it("estorno da mensalidade com cupom conta como pagamento do plano (vira pendente)", async () => {
      orgFindUnique.mockResolvedValue({ id: "org-1", mpPreapprovalId: "pre-1" });
      orgFindOrThrow.mockResolvedValue({ ...org, subscriptionStatus: "ACTIVE", currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000) });
      couponFindFirst.mockResolvedValue({ documentHash: "h1", confirmedAt: new Date() });
      obterPagamento.mockResolvedValue(pagamento({ transaction_amount: 104.3, status: "charged_back" }));
      await webhook("123");
      expect(orgUpdate.mock.calls[0][0].data).toMatchObject({ subscriptionStatus: "PAST_DUE" });
      expect(atualizarValorPreapproval).not.toHaveBeenCalled();
      expect(couponUpdate).not.toHaveBeenCalled();
    });
  });

  it("tipo ignorado → 200 para o MP não reenviar", async () => {
    const res = await webhook("9", "merchant_order");
    expect(res.status).toBe(200);
    expect(obterPagamento).not.toHaveBeenCalled();
  });
});
