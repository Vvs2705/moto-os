import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const orgFindMany = vi.fn(), emailCreate = vi.fn(), emailDelete = vi.fn(), enviar = vi.fn();
vi.mock("@/lib/db", () => ({ db: {
  organization: { findMany: (...a: unknown[]) => orgFindMany(...a) },
  organizationEmail: { create: (...a: unknown[]) => emailCreate(...a), delete: (...a: unknown[]) => emailDelete(...a) },
} }));
vi.mock("./email", async (orig) => ({ ...(await orig<typeof import("./email")>()), enviarEmail: (...a: unknown[]) => enviar(...a) }));
process.env.COUPON_HMAC_KEY = "chave-de-teste-com-mais-de-32-caracteres!!";
process.env.APP_URL = "https://app.test";
const { enviarLembretesTeste } = await import("./lembretes");

const DAY = 86_400_000;
const agora = new Date("2026-10-25T04:00:00Z");
const dono = { name: "Ana Souza", email: "ana@oficina.test", active: true, emailVerifiedAt: new Date() };
const oficina = (diasDesdeFim: number, over: Record<string, unknown> = {}) => ({
  id: "org-1", name: "Oficina da Ana", trialEndsAt: new Date(agora.getTime() - diasDesdeFim * DAY), marketingOptOutAt: null, mpPreapprovalId: null,
  _count: { billingEvents: 0 }, lifecycleEmails: [], memberships: [{ user: dono }], ...over,
});

beforeEach(() => {
  for (const m of [orgFindMany, emailCreate, emailDelete, enviar]) m.mockReset();
  emailCreate.mockResolvedValue({}); emailDelete.mockResolvedValue({}); enviar.mockResolvedValue({ enviado: true });
});
afterEach(() => { process.env.COUPON_HMAC_KEY = "chave-de-teste-com-mais-de-32-caracteres!!"; });

describe("enviarLembretesTeste", () => {
  it("dia 3 depois do teste: e-mail do cupom com link de descadastro e List-Unsubscribe", async () => {
    orgFindMany.mockResolvedValue([oficina(3)]);
    expect(await enviarLembretesTeste(agora)).toEqual({ enviados: 1, falhas: 0, pulados: 0 });
    expect(emailCreate).toHaveBeenCalledWith({ data: { organizationId: "org-1", kind: "TESTE_VENCIDO_CUPOM" } });
    const msg = enviar.mock.calls[0][0];
    expect(msg.para).toBe("ana@oficina.test");
    expect(msg.texto).toContain("30% de desconto");
    expect(msg.texto).toContain("https://app.test/descadastrar?o=org-1&t=");
    expect(msg.headers["List-Unsubscribe"]).toContain("/descadastrar?o=org-1");
  });

  it("véspera da exclusão (dia 89): aviso informativo com a data", async () => {
    orgFindMany.mockResolvedValue([oficina(89)]);
    await enviarLembretesTeste(agora);
    expect(emailCreate.mock.calls[0][0].data.kind).toBe("EXCLUSAO_VESPERA");
    expect(enviar.mock.calls[0][0].assunto).toContain("amanhã");
  });

  it("aviso de exclusão nunca vai para quem o cron não vai anonimizar (abriu assinatura ou tem cobrança)", async () => {
    orgFindMany.mockResolvedValue([oficina(83, { mpPreapprovalId: "pre-1" }), oficina(83, { id: "org-2", _count: { billingEvents: 1 } })]);
    expect(await enviarLembretesTeste(agora)).toEqual({ enviados: 0, falhas: 0, pulados: 2 });
    expect(enviar).not.toHaveBeenCalled();
  });

  it("oferta respeita o descadastro e o cupom desligado; aviso de exclusão continua sem a oferta", async () => {
    orgFindMany.mockResolvedValue([oficina(3, { marketingOptOutAt: new Date() })]);
    expect((await enviarLembretesTeste(agora)).pulados).toBe(1);

    delete process.env.COUPON_HMAC_KEY;
    orgFindMany.mockResolvedValue([oficina(83)]);
    await enviarLembretesTeste(agora);
    const msg = enviar.mock.calls[0][0];
    expect(msg.texto).not.toContain("desconto");
    expect(msg.headers).toBeUndefined();
  });

  it("só e-mail confirmado de dono ativo", async () => {
    orgFindMany.mockResolvedValue([oficina(3, { memberships: [{ user: { ...dono, emailVerifiedAt: null } }] })]);
    expect((await enviarLembretesTeste(agora)).pulados).toBe(1);
    expect(emailCreate).not.toHaveBeenCalled();
  });

  it("envio falhou: libera o registro para tentar amanhã; outra execução já pegou: não manda em dobro", async () => {
    enviar.mockResolvedValue({ enviado: false, motivo: "RESEND_API_KEY não configurada" });
    orgFindMany.mockResolvedValue([oficina(3)]);
    expect((await enviarLembretesTeste(agora)).falhas).toBe(1);
    expect(emailDelete).toHaveBeenCalledWith({ where: { organizationId_kind: { organizationId: "org-1", kind: "TESTE_VENCIDO_CUPOM" } } });

    enviar.mockClear();
    emailCreate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" }));
    await enviarLembretesTeste(agora);
    expect(enviar).not.toHaveBeenCalled();
  });
});
