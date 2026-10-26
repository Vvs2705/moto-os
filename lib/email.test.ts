import { afterEach, describe, expect, it, vi } from "vitest";
import { SUBSCRIPTION_RULES, formatBRL } from "@/packages/domain/src/plans";
import { SUPPORT_EMAIL } from "@/packages/domain/src/support";
import { emailAvisoVencimento, emailBoasVindasEPoliticas, emailConfirmacaoConta, emailRecuperarSenha, enviarEmail } from "./email";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("enviarEmail", () => {
  it("sem RESEND_API_KEY não lança e devolve enviado:false", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("NODE_ENV", "test");
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const r = await enviarEmail({ para: "x@y.com", assunto: "Teste", html: "<p>oi</p>", texto: "oi" });
    expect(r).toEqual({ enviado: false, motivo: expect.stringContaining("RESEND_API_KEY") });
    expect(info).toHaveBeenCalled(); // fora de produção imprime o conteúdo
    info.mockRestore();
  });

  it("com chave: POST na API do Resend com Bearer, from e assunto prefixado", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_teste");
    vi.stubEnv("RESEND_FROM", "Moto-OS <nao-responda@exemplo.com>");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "abc" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await enviarEmail({ para: "x@y.com", assunto: "Teste", html: "<p>oi</p>", texto: "oi" });
    expect(r).toEqual({ enviado: true, id: "abc" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_teste");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ from: "Moto-OS <nao-responda@exemplo.com>", to: ["x@y.com"], subject: "[Moto-OS] Teste", html: "<p>oi</p>", text: "oi" });
    // resposta do cliente cai no suporte, não no remetente "não responda"
    expect(body.reply_to).toBe(SUPPORT_EMAIL);
  });

  it("erro HTTP do Resend vira enviado:false, sem lançar", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_teste");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 403 })));
    const r = await enviarEmail({ para: "x@y.com", assunto: "T", html: "", texto: "" });
    expect(r.enviado).toBe(false);
  });
});

describe("templates", () => {
  it("recuperação de senha traz o link, o prazo de 1 hora, escapa o nome e mostra o suporte", () => {
    const e = emailRecuperarSenha({ nome: "<b>Zé</b>", link: "https://app/login/redefinir?token=abc" });
    expect(e.assunto).toContain("Redefinir");
    expect(e.html).toContain("https://app/login/redefinir?token=abc");
    expect(e.html).toContain("1 hora");
    expect(e.html).not.toContain("<b>Zé</b>");
    expect(e.html).toContain(SUPPORT_EMAIL);
    expect(e.texto).toContain("https://app/login/redefinir?token=abc");
  });

  it("confirmação traz o link, o prazo de 48 h e escapa o nome", () => {
    const e = emailConfirmacaoConta({ nome: "<b>Zé</b>", link: "https://app/verificar-email?token=abc" });
    expect(e.assunto).toContain("Confirme seu e-mail");
    expect(e.html).toContain("https://app/verificar-email?token=abc");
    expect(e.html).toContain("48 horas");
    expect(e.html).toContain("&lt;b&gt;Zé&lt;/b&gt;");
    expect(e.html).not.toContain("<b>Zé</b>");
    expect(e.texto).toContain("https://app/verificar-email?token=abc");
  });

  it("boas-vindas comunica as regras, os preços, a versão dos termos e o aceite", () => {
    const e = emailBoasVindasEPoliticas({
      nome: "Maria Silva", oficina: "Oficina da Maria", plano: "OFICINA", fimDoTeste: new Date("2026-09-18T12:00:00Z"),
      aceitoEm: new Date("2026-09-04T15:30:00Z"), linkTermos: "https://app/termos", linkPrivacidade: "https://app/privacidade", linkAssinatura: "https://app/settings",
    });
    // formatBRL usa espaço não separável depois de "R$": compara com a própria função, não com literal.
    for (const trecho of ["14 dias", "sem cartão", formatBRL(9500), formatBRL(14900), formatBRL(299000), "7 dias de tolerância", "somente leitura", "Nada é apagado", "30 dias sem internet", "90 dias", "12 meses", SUBSCRIPTION_RULES.termsVersion, "18/09/2026", "04/09/2026", "12:30", "https://app/termos", "https://app/privacidade", "https://app/settings"]) {
      expect(e.html, trecho).toContain(trecho);
      expect(e.texto, trecho).toContain(trecho);
    }
    expect(e.html).toContain("Bem-vindo, Maria!");
  });

  it("aviso de vencimento diferencia teste de assinatura e explica a tolerância", () => {
    const vence = new Date(Date.now() + 3 * 86_400_000);
    const t = emailAvisoVencimento({ nome: "Zé", oficina: "Zé Motos", tipo: "teste", vence, linkAssinatura: "https://app/settings" });
    expect(t.assunto).toMatch(/teste grátis termina em 3 dias/);
    const a = emailAvisoVencimento({ nome: "Zé", oficina: "Zé Motos", tipo: "assinatura", vence, linkAssinatura: "https://app/settings" });
    expect(a.assunto).toMatch(/assinatura vence em 3 dias/);
    expect(a.html).toContain("7 dias de tolerância");
    expect(a.html).toContain("https://app/settings");
  });
});

describe("e-mails do teste vencido", () => {
  it("aviso de fim do teste diz que os dados são anonimizados depois da guarda (não mais 'nada é apagado')", () => {
    const e = emailAvisoVencimento({ nome: "Ana", oficina: "Oficina", tipo: "teste", vence: new Date(Date.now() + 2 * 86_400_000), linkAssinatura: "https://x/a" });
    expect(e.texto).toContain(`${SUBSCRIPTION_RULES.retentionDays} dias depois do fim do teste`);
    expect(e.texto).not.toContain("Nada é apagado");
  });

  it("enviarEmail repassa cabeçalhos (List-Unsubscribe) ao Resend", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_teste");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "abc" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await enviarEmail({ para: "x@y.com", assunto: "T", html: "<p>oi</p>", texto: "oi", headers: { "List-Unsubscribe": "<https://x/d>" } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).headers).toEqual({ "List-Unsubscribe": "<https://x/d>" });
  });
});
