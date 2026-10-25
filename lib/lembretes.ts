// E-mails do teste grátis vencido, chamados pelo cron diário. Quando mandar cada um está em
// packages/domain/src/cupom.ts (lembreteDevido); aqui só banco e envio. Um e-mail por tipo por oficina:
// OrganizationEmail (único por oficina+tipo) é gravado ANTES do envio, então duas execuções do cron não
// mandam em dobro; se o envio falhar, o registro sai e o cron tenta de novo amanhã.
import { Prisma } from "@prisma/client";
import { CUPOM_VOLTA, LEMBRETES_TESTE, dataExclusaoTeste, lembreteDevido, type LembreteTeste } from "@/packages/domain/src/cupom";
import { SUBSCRIPTION_RULES } from "@/packages/domain/src/plans";
import { db } from "./db";
import { cupomDisponivel, linkDescadastro } from "./cupom";
import { emailAvisoVencimento, emailExclusaoTeste, emailTesteVencidoCupom, enviarEmail, type Email } from "./email";
import { appUrl } from "./mercadopago";

const DAY = 86_400_000;
/** Teto por execução: o plano grátis do Resend aceita 100 por dia e o cadastro também manda e-mail. */
export const MAX_EMAILS_POR_EXECUCAO = 80;
const PROMOCIONAL = new Set(LEMBRETES_TESTE.filter((l) => l.promocional).map((l) => l.tipo));
const EXCLUSAO = new Set<LembreteTeste>(["EXCLUSAO_7_DIAS", "EXCLUSAO_VESPERA"]);

export type ResultadoLembretes = { enviados: number; falhas: number; pulados: number };

export async function enviarLembretesTeste(agora = new Date()): Promise<ResultadoLembretes> {
  const orgs = await db.organization.findMany({
    where: {
      subscriptionStatus: "TRIALING",
      trialEndsAt: { gt: new Date(agora.getTime() - SUBSCRIPTION_RULES.retentionDays * DAY), lte: new Date(agora.getTime() + 2 * DAY) },
    },
    orderBy: { trialEndsAt: "asc" },
    select: {
      id: true, name: true, trialEndsAt: true, marketingOptOutAt: true, mpPreapprovalId: true,
      _count: { select: { billingEvents: true } },
      lifecycleEmails: { select: { kind: true } },
      memberships: { where: { role: "OWNER" }, select: { user: { select: { name: true, email: true, active: true, emailVerifiedAt: true } } } },
    },
  });

  const base = appUrl();
  const linkAssinatura = `${base}/settings/assinatura`;
  const cupomLigado = cupomDisponivel();
  const r: ResultadoLembretes = { enviados: 0, falhas: 0, pulados: 0 };

  for (const org of orgs) {
    if (r.enviados + r.falhas >= MAX_EMAILS_POR_EXECUCAO) break;
    const tipo = lembreteDevido(org.trialEndsAt!, agora, new Set(org.lifecycleEmails.map((e) => e.kind)));
    if (!tipo) continue;
    // Aviso de exclusão só para quem o cron vai mesmo anonimizar (mesmo filtro da retenção): oficina que
    // já abriu assinatura ou tem evento de cobrança é revisada à mão e não pode receber "vamos apagar".
    const seraExcluida = !org.mpPreapprovalId && org._count.billingEvents === 0;
    const oferta = cupomLigado && !org.marketingOptOutAt;
    if ((EXCLUSAO.has(tipo) && !seraExcluida) || (PROMOCIONAL.has(tipo) && !oferta)) { r.pulados += 1; continue; }
    // Só e-mail confirmado: endereço não confirmado pode ser de outra pessoa (cadastro feito por terceiro).
    const donos = org.memberships.map((m) => m.user).filter((u) => u.active && u.emailVerifiedAt);
    if (donos.length === 0) { r.pulados += 1; continue; }

    try { await db.organizationEmail.create({ data: { organizationId: org.id, kind: tipo } }); }
    catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue; // outra execução já pegou
      throw err;
    }

    const exclusaoEm = dataExclusaoTeste(org.trialEndsAt!);
    const descadastro = linkDescadastro(base, org.id);
    const cupom = oferta ? { codigo: CUPOM_VOLTA.codigo, percentual: CUPOM_VOLTA.percentual } : null;
    let algumEnviado = false;
    for (const dono of donos) {
      const comum = { nome: dono.name, oficina: org.name, exclusaoEm, linkAssinatura, linkDescadastro: descadastro };
      const email: Email =
        tipo === "TESTE_ACABANDO" ? emailAvisoVencimento({ nome: dono.name, oficina: org.name, tipo: "teste", vence: org.trialEndsAt!, linkAssinatura })
        : tipo === "TESTE_VENCIDO_CUPOM" ? emailTesteVencidoCupom({ ...comum, cupom: cupom! })
        : emailExclusaoTeste({ ...comum, dias: tipo === "EXCLUSAO_VESPERA" ? 1 : 7, cupom });
      const comOferta = tipo === "TESTE_VENCIDO_CUPOM" || (EXCLUSAO.has(tipo) && cupom);
      const res = await enviarEmail({ para: dono.email, ...email, headers: comOferta ? { "List-Unsubscribe": `<${descadastro}>` } : undefined });
      if (res.enviado) algumEnviado = true;
    }
    if (algumEnviado) r.enviados += 1;
    else {
      r.falhas += 1;
      await db.organizationEmail.delete({ where: { organizationId_kind: { organizationId: org.id, kind: tipo } } });
    }
  }
  return r;
}
