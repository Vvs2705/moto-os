// E-mails transacionais via Resend (API HTTP direta, sem SDK). Sem RESEND_API_KEY nunca lança:
// devolve { enviado:false, motivo } e, FORA de produção, imprime o conteúdo no console para o dev
// copiar o link. Templates em PT-BR, HTML simples com estilo inline, sem imagem externa.
import { SUPPORT_EMAIL } from "@/packages/domain/src/support";
import { PLANS, SUBSCRIPTION_RULES, formatBRL, type PlanCode } from "@/packages/domain/src/plans";

const PREFIXO = "[Moto-OS] ";
const RESEND_URL = "https://api.resend.com/emails";
const FROM_PADRAO = "Moto-OS <nao-responda@vstack-solutions.com.br>";

export type Email = { assunto: string; html: string; texto: string };
export type ResultadoEnvio = { enviado: true; id?: string } | { enviado: false; motivo: string };

export async function enviarEmail({ para, assunto, html, texto, headers }: Email & { para: string; headers?: Record<string, string> }): Promise<ResultadoEnvio> {
  const apiKey = process.env.RESEND_API_KEY;
  const subject = assunto.startsWith(PREFIXO) ? assunto : PREFIXO + assunto;
  if (!apiKey) {
    if (process.env.NODE_ENV !== "production") console.info(`[email] RESEND_API_KEY ausente; não enviado.\nPara: ${para}\nAssunto: ${subject}\n\n${texto}\n`);
    return { enviado: false, motivo: "RESEND_API_KEY não configurada" };
  }
  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.RESEND_FROM || FROM_PADRAO, to: [para], subject, html, text: texto, reply_to: SUPPORT_EMAIL, ...(headers ? { headers } : {}) }),
    });
    if (!res.ok) return { enviado: false, motivo: `Resend respondeu HTTP ${res.status}` };
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { enviado: true, id: data.id };
  } catch (e) {
    return { enviado: false, motivo: e instanceof Error ? e.message : "falha de rede" };
  }
}

// --- Templates ---

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dataBR = (d: Date) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" }).format(d);
const dataHoraBR = (d: Date) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(d) + " (horário de Brasília)";
const R = SUBSCRIPTION_RULES;

/** Moldura comum: 560px, fonte do sistema, cores da marca, sem imagem. */
function moldura(titulo: string, corpo: string) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;padding:0;background:#0b0f14;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<div style="max-width:560px;margin:24px auto;background:#121923;border:1px solid #283444;border-radius:16px;overflow:hidden;">
<div style="padding:20px 28px;border-bottom:1px solid #283444;"><span style="font-size:22px;font-weight:900;color:#eef3f8;">Moto<span style="color:#f59e0b;">-OS</span></span></div>
<div style="padding:24px 28px;color:#eef3f8;font-size:15px;line-height:1.6;"><h1 style="margin:0 0 16px;font-size:20px;">${titulo}</h1>${corpo}</div>
<div style="padding:14px 28px;border-top:1px solid #283444;font-size:12px;color:#94a3b8;">Moto-OS · Gestão para oficinas de motos · VSTACK Solutions<br>Dúvidas ou dificuldades: responda este e-mail ou escreva para <a href="mailto:${SUPPORT_EMAIL}" style="color:#f59e0b;">${SUPPORT_EMAIL}</a>.</div>
</div></body></html>`;
}
const botao = (href: string, rotulo: string) => `<p style="margin:20px 0;"><a href="${esc(href)}" style="display:inline-block;background:#f59e0b;color:#111827;font-weight:800;padding:12px 20px;border-radius:10px;text-decoration:none;">${rotulo}</a></p>`;
const p = (html: string) => `<p style="margin:0 0 12px;">${html}</p>`;
const muted = (html: string) => `<p style="margin:12px 0 0;font-size:13px;color:#94a3b8;">${html}</p>`;

export function emailConfirmacaoConta({ nome, link }: { nome: string; link: string }): Email {
  const assunto = "Confirme seu e-mail para ativar o Moto-OS";
  const html = moldura("Confirme seu e-mail", [
    p(`Olá, <strong>${esc(nome)}</strong>! Falta um passo para ativar sua conta no Moto-OS: confirme que este e-mail é seu.`),
    botao(link, "Confirmar e-mail"),
    p(`Se o botão não abrir, copie e cole este endereço no navegador:<br><span style="word-break:break-all;color:#94a3b8;">${esc(link)}</span>`),
    muted(`O link vale por <strong>48 horas</strong>. Se você não criou uma conta no Moto-OS, ignore esta mensagem; nada será ativado.`),
  ].join(""));
  const texto = `Olá, ${nome}!\n\nConfirme seu e-mail para ativar sua conta no Moto-OS. Abra o link abaixo (vale por 48 horas):\n${link}\n\nSe você não criou uma conta, ignore esta mensagem.`;
  return { assunto, html, texto };
}

export function emailRecuperarSenha({ nome, link }: { nome: string; link: string }): Email {
  const assunto = "Redefinir sua senha do Moto-OS";
  const html = moldura("Redefinir senha", [
    p(`Olá, <strong>${esc(nome)}</strong>! Recebemos um pedido para criar uma senha nova para sua conta no Moto-OS.`),
    botao(link, "Criar senha nova"),
    p(`Se o botão não abrir, copie e cole este endereço no navegador:<br><span style="word-break:break-all;color:#94a3b8;">${esc(link)}</span>`),
    muted(`O link vale por <strong>1 hora</strong> e funciona uma vez só. Ao trocar a senha, todos os computadores e navegadores conectados saem e precisam entrar de novo. Se não foi você, ignore esta mensagem: sua senha atual continua valendo.`),
  ].join(""));
  const texto = `Olá, ${nome}!\n\nRecebemos um pedido para criar uma senha nova no Moto-OS. Abra o link abaixo (vale por 1 hora, uso único):\n${link}\n\nSe não foi você, ignore esta mensagem: sua senha atual continua valendo.`;
  return { assunto, html, texto };
}

export type BoasVindasParams = {
  nome: string; oficina: string; plano: PlanCode; fimDoTeste: Date;
  linkTermos: string; linkPrivacidade: string; linkAssinatura: string;
  /** Data/hora do aceite dos termos no cadastro (registro). Padrão: agora. */
  aceitoEm?: Date;
};

/** Regras da assinatura, em texto simples, para o e-mail e para o histórico do contratante. */
export function regrasAssinatura(): string[] {
  return [
    `Teste grátis de ${R.trialDays} dias, sem cartão, com tudo do plano ${PLANS.OFICINA.name}.`,
    `Assinatura vencida: ${R.graceDays} dias de tolerância com tudo funcionando e aviso na tela. Depois disso o sistema fica somente leitura. Nada é apagado.`,
    `O aplicativo da oficina (Windows) funciona até ${R.offlineDays} dias sem internet.`,
    `Se cancelar, ou se o teste acabar sem assinatura, seus dados ficam guardados por ${R.retentionDays} dias e podem ser exportados. Depois são anonimizados.`,
    `Preço travado por ${R.priceLockMonths} meses: reajuste vale só para novos assinantes nesse período.`,
    `Cancelamento a qualquer momento, sem multa.`,
  ];
}

const linhaPlano = (c: PlanCode) => {
  const pl = PLANS[c];
  const preco = `${formatBRL(pl.monthlyCents)}/mês ou ${formatBRL(pl.yearlyCents)}/ano (2 meses grátis)`;
  return { nome: pl.name, preco: pl.contactSales ? `a partir de ${preco}` : preco, descricao: pl.description };
};

export function emailBoasVindasEPoliticas(a: BoasVindasParams): Email {
  const aceitoEm = a.aceitoEm ?? new Date();
  const planos = (Object.keys(PLANS) as PlanCode[]).map(linhaPlano);
  const assunto = `Bem-vindo ao Moto-OS: seu teste grátis e as regras da assinatura`;
  const html = moldura(`Bem-vindo, ${esc(nome1(a.nome))}!`, [
    p(`A oficina <strong>${esc(a.oficina)}</strong> está cadastrada no Moto-OS. Seu teste grátis com tudo do plano <strong>${esc(PLANS[a.plano].name)}</strong> vai até <strong>${dataBR(a.fimDoTeste)}</strong>. Não pedimos cartão.`),
    `<h2 style="font-size:16px;margin:20px 0 8px;">Planos e preços</h2>`,
    `<table style="width:100%;border-collapse:collapse;font-size:14px;">${planos.map((x) => `<tr><td style="padding:8px 0;border-top:1px solid #283444;"><strong>${esc(x.nome)}</strong><br><span style="color:#94a3b8;">${esc(x.descricao)}</span></td><td style="padding:8px 0;border-top:1px solid #283444;text-align:right;white-space:nowrap;">${esc(x.preco)}</td></tr>`).join("")}</table>`,
    `<h2 style="font-size:16px;margin:20px 0 8px;">Como funciona a assinatura</h2>`,
    `<ul style="margin:0;padding-left:20px;">${regrasAssinatura().map((r) => `<li style="margin:0 0 6px;">${esc(r)}</li>`).join("")}</ul>`,
    botao(a.linkAssinatura, "Ver minha assinatura"),
    `<h2 style="font-size:16px;margin:20px 0 8px;">Registro do aceite</h2>`,
    p(`Termos de uso e Política de privacidade, versão <strong>${R.termsVersion}</strong>, aceitos por ${esc(a.nome)} em <strong>${dataHoraBR(aceitoEm)}</strong>.`),
    p(`<a href="${esc(a.linkTermos)}" style="color:#f59e0b;">Termos de uso</a> · <a href="${esc(a.linkPrivacidade)}" style="color:#f59e0b;">Política de privacidade</a>`),
    muted(`Guarde este e-mail: ele é o seu registro de que as regras foram comunicadas. Dúvidas? Responda pela área de suporte dentro do sistema.`),
  ].join(""));
  const texto = [
    `Bem-vindo, ${a.nome}!`,
    ``,
    `A oficina ${a.oficina} está cadastrada no Moto-OS. Seu teste grátis com tudo do plano ${PLANS[a.plano].name} vai até ${dataBR(a.fimDoTeste)}. Não pedimos cartão.`,
    ``,
    `PLANOS E PREÇOS`,
    ...planos.map((x) => `- ${x.nome}: ${x.preco}`),
    ``,
    `COMO FUNCIONA A ASSINATURA`,
    ...regrasAssinatura().map((r) => `- ${r}`),
    ``,
    `Minha assinatura: ${a.linkAssinatura}`,
    ``,
    `REGISTRO DO ACEITE`,
    `Termos de uso e Política de privacidade, versão ${R.termsVersion}, aceitos por ${a.nome} em ${dataHoraBR(aceitoEm)}.`,
    `Termos: ${a.linkTermos}`,
    `Privacidade: ${a.linkPrivacidade}`,
  ].join("\n");
  return { assunto, html, texto };
}

export type AvisoVencimentoParams = {
  nome: string; oficina: string;
  /** "teste" = fim do período de teste; "assinatura" = fim do período pago. */
  tipo: "teste" | "assinatura";
  /** Data do marco (fim do teste / vencimento). */
  vence: Date;
  linkAssinatura: string;
};

/** Aviso de vencimento (uso futuro pelo cron). Só o template; quem decide quando mandar é o cron. */
export function emailAvisoVencimento(a: AvisoVencimentoParams): Email {
  const dias = Math.ceil((a.vence.getTime() - Date.now()) / 86_400_000);
  const quando = dias > 1 ? `em ${dias} dias (${dataBR(a.vence)})` : dias === 1 ? `amanhã (${dataBR(a.vence)})` : `hoje`;
  const oQue = a.tipo === "teste" ? "Seu período de teste termina" : "Sua assinatura vence";
  const assunto = a.tipo === "teste" ? `Seu teste grátis termina ${quando}` : `Sua assinatura vence ${quando}`;
  const depois = a.tipo === "teste"
    ? `Depois do fim do teste você tem ${R.graceDays} dias de tolerância com tudo funcionando. Passado esse prazo, o sistema fica somente leitura. Se a oficina não assinar em até ${R.retentionDays} dias depois do fim do teste, os dados pessoais são anonimizados de forma definitiva.`
    : `Depois do vencimento você tem ${R.graceDays} dias de tolerância com tudo funcionando. Passado esse prazo, o sistema fica somente leitura até a regularização. Nada é apagado.`;
  const html = moldura(assunto, [
    p(`Olá, <strong>${esc(nome1(a.nome))}</strong>. ${oQue} ${quando} para a oficina <strong>${esc(a.oficina)}</strong>.`),
    p(esc(depois)),
    botao(a.linkAssinatura, a.tipo === "teste" ? "Escolher meu plano" : "Regularizar assinatura"),
    muted(`Pagamento pelo Mercado Pago (Pix ou cartão). Cancelamento a qualquer momento, sem multa.`),
  ].join(""));
  const texto = `Olá, ${a.nome}.\n\n${oQue} ${quando} para a oficina ${a.oficina}.\n${depois}\n\nAssinatura: ${a.linkAssinatura}`;
  return { assunto, html, texto };
}

export type CupomParams = { nome: string; oficina: string; exclusaoEm: Date; linkAssinatura: string; linkDescadastro: string };

const linhaCupom = (c: { codigo: string; percentual: number }) =>
  `Assinando o plano mensal agora, a primeira mensalidade sai com <strong>${c.percentual}% de desconto</strong> (cupom ${esc(c.codigo)}, uma vez por CPF ou CNPJ). Da segunda em diante vale o preço normal.`;
const rodapeOferta = (link: string) => muted(`Não quer mais receber ofertas do Moto-OS? <a href="${esc(link)}" style="color:#94a3b8;">Sair da lista de ofertas</a>. Avisos sobre a sua conta continuam chegando.`);

/** Teste vencido há poucos dias: os dados estão guardados e o cupom de volta vale. É e-mail de oferta. */
export function emailTesteVencidoCupom(a: CupomParams & { cupom: { codigo: string; percentual: number } }): Email {
  const assunto = `Seu teste acabou: ${a.cupom.percentual}% de desconto na primeira mensalidade`;
  const html = moldura("Seus dados continuam aqui", [
    p(`Olá, <strong>${esc(nome1(a.nome))}</strong>. O teste grátis da oficina <strong>${esc(a.oficina)}</strong> terminou, mas nada foi perdido: clientes, motos, ordens de serviço e estoque continuam guardados.`),
    p(linhaCupom(a.cupom)),
    botao(a.linkAssinatura, "Assinar com desconto"),
    muted(`Se a oficina não assinar, os dados pessoais serão anonimizados de forma definitiva em ${dataBR(a.exclusaoEm)}.`),
    rodapeOferta(a.linkDescadastro),
  ].join(""));
  const texto = `Olá, ${a.nome}.\n\nO teste grátis da oficina ${a.oficina} terminou, mas seus dados continuam guardados.\nAssinando o plano mensal agora, a primeira mensalidade sai com ${a.cupom.percentual}% de desconto (cupom ${a.cupom.codigo}, uma vez por CPF ou CNPJ). Da segunda em diante vale o preço normal.\n\nAssinar: ${a.linkAssinatura}\n\nSe a oficina não assinar, os dados pessoais serão anonimizados de forma definitiva em ${dataBR(a.exclusaoEm)}.\n\nSair da lista de ofertas: ${a.linkDescadastro}`;
  return { assunto, html, texto };
}

/** Aviso de exclusão do teste vencido (7 dias antes e na véspera). Informativo; o cupom entra se ainda valer. */
export function emailExclusaoTeste(a: CupomParams & { dias: number; cupom: { codigo: string; percentual: number } | null }): Email {
  const quando = a.dias <= 1 ? "amanhã" : `em ${a.dias} dias`;
  const assunto = `Os dados da sua oficina serão removidos ${quando}`;
  const html = moldura(`Os dados serão removidos ${quando}`, [
    p(`Olá, <strong>${esc(nome1(a.nome))}</strong>. O teste grátis da oficina <strong>${esc(a.oficina)}</strong> terminou e a conta não foi assinada. Pela nossa política de privacidade, em <strong>${dataBR(a.exclusaoEm)}</strong> os dados pessoais cadastrados (clientes, motos, contatos e usuários) serão anonimizados de forma definitiva e a conta deixa de existir, sem como recuperar.`),
    p(`Para manter tudo, basta assinar antes dessa data. Se preferir, entre no sistema e exporte o que quiser guardar.`),
    a.cupom ? p(linhaCupom(a.cupom)) : "",
    botao(a.linkAssinatura, "Manter meus dados"),
    muted(`Depois da exclusão, um cadastro novo com este e-mail começa do zero.`),
    a.cupom ? rodapeOferta(a.linkDescadastro) : "",
  ].join(""));
  const texto = `Olá, ${a.nome}.\n\nO teste grátis da oficina ${a.oficina} terminou e a conta não foi assinada. Em ${dataBR(a.exclusaoEm)} os dados pessoais cadastrados serão anonimizados de forma definitiva e a conta deixa de existir, sem como recuperar.\nPara manter tudo, basta assinar antes dessa data.${a.cupom ? `\nAssinando o plano mensal agora, a primeira mensalidade sai com ${a.cupom.percentual}% de desconto (cupom ${a.cupom.codigo}, uma vez por CPF ou CNPJ).` : ""}\n\nAssinar: ${a.linkAssinatura}\n\nDepois da exclusão, um cadastro novo com este e-mail começa do zero.${a.cupom ? `\n\nSair da lista de ofertas: ${a.linkDescadastro}` : ""}`;
  return { assunto, html, texto };
}

/** Primeiro nome, para a saudação. */
const nome1 = (nome: string) => nome.trim().split(/\s+/)[0] || nome;
