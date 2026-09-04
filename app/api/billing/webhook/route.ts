// Webhook do Mercado Pago (payment + subscription_preapproval). Nunca confia no corpo: valida o HMAC,
// consulta o recurso na API do MP e só então aplica. Idempotente por BillingEvent.externalId.
// Não faz console.log do corpo/headers (nada de token ou dado do pagador em log).
import { db } from "@/lib/db";
import { aplicarEventoCobranca } from "@/lib/billing";
import { mpConfigurado, obterPagamento, obterPreapproval, planoDoValor, validarAssinaturaWebhook } from "@/lib/mercadopago";

const MAX_IDADE_SEG = 300;
const IGNORADOS = new Set(["subscription_authorized_payment", "merchant_order", "plan", "invoice", "point_integration_wh"]);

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
      const org = p.external_reference ? await db.organization.findUnique({ where: { id: p.external_reference }, select: { id: true } }) : null;
      if (!org) return Response.json({ error: "Organização não encontrada." }, { status: 400 });
      const amountCents = Math.round(Number(p.transaction_amount) * 100);
      const paidAt = new Date(p.date_approved ?? p.date_created ?? Date.now());
      const r = await aplicarEventoCobranca({
        externalId: `payment:${p.id}:${p.status}`, type: "payment", status: p.status, organizationId: org.id, amountCents, paidAt,
        ...planoDoValor(amountCents), raw: p,
      });
      return Response.json({ ok: true, ...r });
    }
    if (tipo === "subscription_preapproval" || tipo === "preapproval") {
      const pa = await obterPreapproval(dataId);
      const org = await db.organization.findFirst({
        where: { OR: [{ mpPreapprovalId: pa.id }, ...(pa.external_reference ? [{ id: pa.external_reference }] : [])] }, select: { id: true },
      });
      if (!org) return Response.json({ error: "Organização não encontrada." }, { status: 400 });
      const r = await aplicarEventoCobranca({ externalId: `preapproval:${pa.id}:${pa.status}`, type: "preapproval", status: pa.status, organizationId: org.id, raw: pa });
      return Response.json({ ok: true, ...r });
    }
    return Response.json({ error: "Payload desconhecido." }, { status: 400 });
  } catch (err) {
    // Falha ao consultar o MP ou gravar: 502 faz o MP reenviar mais tarde.
    return Response.json({ error: err instanceof Error ? err.message : "Erro ao processar." }, { status: 502 });
  }
}
