// Webhook do Mercado Pago (payment + subscription_preapproval). Nunca confia no corpo: valida o HMAC,
// consulta o recurso na API do MP e só então aplica. Idempotente por BillingEvent.externalId.
// Não faz console.log do corpo/headers (nada de token ou dado do pagador em log).
import { db } from "@/lib/db";
import { aplicarEventoCobranca } from "@/lib/billing";
import { audit } from "@/lib/audit";
import { atualizarValorPreapproval, mpConfigurado, obterPagamento, type MpPagamento, obterPreapproval, planoDoValor, validarAssinaturaWebhook } from "@/lib/mercadopago";
import { planoDoValorComCupom } from "@/packages/domain/src/cupom";
import { registrarPagadorDoCupom } from "@/lib/cupom";
import { PLANS } from "@/packages/domain/src/plans";

const MAX_IDADE_SEG = 300;
const IGNORADOS = new Set(["subscription_authorized_payment", "merchant_order", "plan", "invoice", "point_integration_wh"]);

/** O que fica guardado do pagamento: sem e-mail, documento ou nome do pagador (LGPD, achado MÉDIO 4). */
const resumoPagamento = (p: MpPagamento) => ({
  id: p.id, status: p.status, transaction_amount: p.transaction_amount, currency_id: p.currency_id ?? null,
  date_created: p.date_created ?? null, date_approved: p.date_approved ?? null,
});

export async function POST(request: Request) {
  if (!mpConfigurado()) return Response.json({ error: "Pagamento não configurado" }, { status: 503 });

  const url = new URL(request.url);
  const body = await request.json().catch(() => ({})) as { type?: string; topic?: string; action?: string; data?: { id?: string | number } };
  const dataId = url.searchParams.get("data.id") ?? url.searchParams.get("id") ?? (body.data?.id != null ? String(body.data.id) : null);
  const tipo = (url.searchParams.get("type") ?? url.searchParams.get("topic") ?? body.type ?? body.topic ?? "").toLowerCase();

  const ok = validarAssinaturaWebhook({
    xSignature: request.headers.get("x-signature"), xRequestId: request.headers.get("x-request-id"), dataId,
    secret: process.env.MERCADO_PAGO_WEBHOOK_SECRET, maxIdadeSegundos: MAX_IDADE_SEG,
  });
  if (!ok) return Response.json({ error: "Assinatura inválida." }, { status: 401 });
  if (!dataId) return Response.json({ error: "Payload desconhecido." }, { status: 400 });
  if (IGNORADOS.has(tipo)) return Response.json({ ok: true, ignorado: tipo }); // 200 para o MP não reenviar

  try {
    if (tipo === "payment") {
      const p = await obterPagamento(dataId);
      const org = p.external_reference ? await db.organization.findUnique({ where: { id: p.external_reference }, select: { id: true, mpPreapprovalId: true } }) : null;
      if (!org) return Response.json({ error: "Organização não encontrada." }, { status: 400 });
      const amountCents = Math.round(Number(p.transaction_amount) * 100);
      const paidAt = new Date(p.date_approved ?? p.date_created ?? Date.now());
      // Só libera acesso o pagamento em reais com o valor exato de um plano (achado MÉDIO 3 de 2026-10-23):
      // preço antigo, pagamento parcial ou outra cobrança da mesma conta MP com o id da org fica só registrado.
      let plano = p.currency_id === "BRL" ? planoDoValor(amountCents) : null;
      // Mensalidade com o cupom de volta. Só vale se: a oficina tem reserva, o pagamento vem da assinatura criada
      // com o desconto (subscription_id do MP; sem ele, a assinatura atual da oficina) e, se aprovado, a assinatura
      // ainda não voltou ao preço cheio. Aprovado → PUT para o preço cheio e a reserva vira "usada". Se o MP recusar
      // o PUT, quem pagou não fica sem acesso: a falha é auditada e o cron tenta de novo todo dia. Fora disso o
      // valor é divergente, como sempre (assinatura velha aberta com desconto nunca libera acesso sozinha).
      let reservaPaga: { documentHash: string; confirmedAt: Date | null; restaurado: boolean } | null = null;
      let falhaPrecoCheio = false;
      const planoCupom = !plano && p.currency_id === "BRL" ? planoDoValorComCupom(amountCents) : null;
      if (planoCupom) {
        const reserva = await db.couponRedemption.findFirst({ where: { organizationId: org.id, preapprovalId: { not: null } }, orderBy: { reservedAt: "desc" }, select: { documentHash: true, confirmedAt: true, fullPriceAt: true, preapprovalId: true } });
        const assinaturaDoPagamento = p.point_of_interaction?.transaction_data?.subscription_id ?? null;
        const daReserva = Boolean(reserva) && (assinaturaDoPagamento ? assinaturaDoPagamento === reserva!.preapprovalId : org.mpPreapprovalId === reserva!.preapprovalId);
        if (reserva && daReserva && (p.status !== "approved" || !reserva.fullPriceAt)) {
          plano = { plan: planoCupom, billingCycle: "MENSAL" };
          if (p.status === "approved") {
            let restaurado = false;
            try { await atualizarValorPreapproval(reserva.preapprovalId!, PLANS[planoCupom].monthlyCents); restaurado = true; }
            catch (err) { falhaPrecoCheio = true; console.error("webhook MP: falha ao voltar a assinatura ao preço cheio", org.id, err instanceof Error ? err.message : err); }
            reservaPaga = { documentHash: reserva.documentHash, confirmedAt: reserva.confirmedAt, restaurado };
          }
        }
      }
      const r = await aplicarEventoCobranca({
        externalId: `payment:${p.id}:${p.status}`, type: "payment", status: p.status, organizationId: org.id, amountCents, paidAt,
        ...plano, valorDivergente: !plano, raw: resumoPagamento(p),
      });
      if (reservaPaga) {
        await db.couponRedemption.update({ where: { documentHash: reservaPaga.documentHash }, data: { confirmedAt: reservaPaga.confirmedAt ?? paidAt, ...(reservaPaga.restaurado ? { fullPriceAt: new Date() } : {}) } });
        await registrarPagadorDoCupom(org.id, p.payer?.identification?.number, paidAt);
      }
      if (falhaPrecoCheio && !r.duplicado) await audit({ organizationId: org.id, action: "billing.cupom.falha_preco_cheio", entity: "Organization", entityId: org.id, after: { paymentId: String(p.id) } });
      return Response.json({ ok: true, ...r });
    }
    if (tipo === "subscription_preapproval" || tipo === "preapproval") {
      const pa = await obterPreapproval(dataId);
      const org = await db.organization.findFirst({
        where: { OR: [{ mpPreapprovalId: pa.id }, ...(pa.external_reference ? [{ id: pa.external_reference }] : [])] }, select: { id: true },
      });
      if (!org) return Response.json({ error: "Organização não encontrada." }, { status: 400 });
      const r = await aplicarEventoCobranca({ externalId: `preapproval:${pa.id}:${pa.status}`, type: "preapproval", status: pa.status, organizationId: org.id, raw: { id: pa.id, status: pa.status, next_payment_date: pa.next_payment_date ?? null } });
      return Response.json({ ok: true, ...r });
    }
    return Response.json({ error: "Payload desconhecido." }, { status: 400 });
  } catch (err) {
    // Falha ao consultar o MP ou gravar: 502 faz o MP reenviar mais tarde. A causa fica só no log do servidor
    // (caminho da API do MP ou mensagem do Prisma não saem na resposta).
    console.error("webhook MP:", err instanceof Error ? err.message : err);
    return Response.json({ error: "Erro ao processar." }, { status: 502 });
  }
}
