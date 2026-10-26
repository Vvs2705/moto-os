// Cron diário (Cloud Scheduler, ver docs/DEPLOY.md). Protegido por CRON_SECRET: o Scheduler manda "Authorization: Bearer <CRON_SECRET>".
// (a) Organizações canceladas com purgeAfter vencido, ou teste vencido há 90 dias → ANONIMIZA dados pessoais (LGPD, lib/lgpd.ts). OS,
//     estoque e financeiro ficam: é o histórico contábil da oficina. (b) Apaga SyncEvent velho SÓ de organização encerrada.
// (c) E-mails do teste vencido (lib/lembretes.ts) e poda da guarda do cupom de volta.
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { anonimizarOrganizacao } from "@/lib/lgpd";
import { deleteOrganizationMedia } from "@/lib/media-storage";
import { enviarLembretesTeste, type ResultadoLembretes } from "@/lib/lembretes";
import { restaurarPrecoCheio } from "@/lib/cupom";
import { SUBSCRIPTION_RULES } from "@/packages/domain/src/plans";
import { CUPOM_VOLTA } from "@/packages/domain/src/cupom";

export const dynamic = "force-dynamic";
const DAY = 86_400_000;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "Não autorizado." }, { status: 401 });

  const now = new Date();
  const guarda = SUBSCRIPTION_RULES.retentionDays * DAY;

  // Cancelada com a guarda vencida, ou teste grátis que acabou há mais de 90 dias sem assinar (decisão do dono,
  // 2026-10-25; privacidade, item 5). No dia 91 a oficina é anonimizada e o e-mail fica livre para um cadastro
  // novo, que começa do zero. Assinar antes tira a oficina de TRIALING e ela sai deste filtro. Quem já iniciou
  // assinatura (preapproval) ou tem qualquer evento de cobrança NUNCA entra aqui: um pagamento perdido ou com
  // valor fora da tabela deixaria a oficina em TRIALING mesmo tendo pago. Esses casos são revisados à mão.
  const orgs = await db.organization.findMany({
    where: { OR: [{ subscriptionStatus: "CANCELED", purgeAfter: { lt: now } }, { subscriptionStatus: "TRIALING", trialEndsAt: { lt: new Date(now.getTime() - guarda) }, mpPreapprovalId: null, billingEvents: { none: {} } }] },
    select: { id: true },
  });
  let clientes = 0, usuarios = 0, arquivos = 0;
  for (const { id } of orgs) {
    // Arquivos ANTES do banco: a anonimização zera purgeAfter e a oficina não volta ao cron. Se o Blob falhar,
    // pula a oficina e tenta de novo amanhã; se o banco falhar depois, as fotos (já devidas) saíram e o resto
    // entra na próxima rodada.
    try { arquivos += await deleteOrganizationMedia(id); }
    catch (err) { console.error("retenção: falha ao apagar mídia; tenta amanhã", id, err instanceof Error ? err.message : err); continue; }
    const r = await db.$transaction((tx) => anonimizarOrganizacao(tx, id), { timeout: 60_000 });
    await audit({ organizationId: id, action: "billing.purge", entity: "Organization", entityId: id, after: { clientes: r.clientes, usuarios: r.usuarios, syncEvents: r.syncEvents } });
    clientes += r.clientes; usuarios += r.usuarios;
  }

  // Cancelamentos com período pago já encerrado viram CANCELED de fato (somente leitura).
  const viradas = await db.organization.updateMany({ where: { canceledAt: { not: null }, subscriptionStatus: { not: "CANCELED" }, currentPeriodEnd: { lt: now } }, data: { subscriptionStatus: "CANCELED" } });
  // Tabela de rate limit: linhas cuja janela já fechou não servem mais.
  const limites = await db.rateLimit.deleteMany({ where: { resetAt: { lt: now } } });
  // O log de SyncEvent é o ÚNICO jeito de um PC novo (segundo balcão, troca de máquina, reinstalação) se
  // popular: ele começa no cursor 0 e reconstrói tudo pelo pull. Podar por idade em toda organização
  // (achado ALTO A2 de 2026-10-23) entregava só os últimos 90 dias, e evento recente apontando para
  // cliente/moto/produto antigo quebrava a FK do SQLite e travava o pull para sempre naquele PC.
  // Enquanto não existe bootstrap por snapshot, só se poda o log de quem está CANCELED e já passou do
  // prazo de guarda (purgeAfter vencido, ou já anonimizado acima e com purgeAfter zerado). Evento REJECTED
  // nunca entra no pull, então não serve ao bootstrap: esse continua podado por idade em qualquer oficina.
  const sync = await db.syncEvent.deleteMany({
    where: {
      receivedAt: { lt: new Date(now.getTime() - guarda) },
      OR: [{ status: "REJECTED" }, { organization: { subscriptionStatus: "CANCELED", OR: [{ purgeAfter: null }, { purgeAfter: { lt: now } }] } }],
    },
  });

  // Guarda do HMAC do cupom (privacidade): usado → 5 anos do uso; reserva que nunca virou pagamento → 30 dias.
  const cupons = await db.couponRedemption.deleteMany({
    where: { OR: [
      { confirmedAt: { lt: new Date(now.getTime() - CUPOM_VOLTA.retencaoAnos * 365 * DAY) } },
      { confirmedAt: null, reservedAt: { lt: new Date(now.getTime() - 30 * DAY) } },
    ] },
  });
  // Por último e isolado: falha no MP ou no envio de e-mail não pode impedir a anonimização acima.
  let precoCheio: Awaited<ReturnType<typeof restaurarPrecoCheio>> | { erro: true } = { erro: true };
  try { precoCheio = await restaurarPrecoCheio(); }
  catch (err) { console.error("retenção: falha ao voltar cupons ao preço cheio", err instanceof Error ? err.message : err); }
  let emails: ResultadoLembretes | { erro: true } = { erro: true };
  try { emails = await enviarLembretesTeste(now); }
  catch (err) { console.error("retenção: falha nos e-mails do teste vencido", err instanceof Error ? err.message : err); }

  return Response.json({ ok: true, cuponsPodados: cupons.count, precoCheio, emails, organizacoesAnonimizadas: orgs.length, arquivosApagados: arquivos, clientesAnonimizados: clientes, usuariosAnonimizados: usuarios, syncEventsApagados: sync.count, assinaturasEncerradas: viradas.count, limitesPodados: limites.count });
}
