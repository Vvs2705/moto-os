// Cliente mínimo do Mercado Pago via fetch (sem SDK). Segredos só por variável de ambiente:
// MERCADO_PAGO_ACCESS_TOKEN (chamadas) e MERCADO_PAGO_WEBHOOK_SECRET (assinatura do webhook).
// Nunca guardamos PAN/CVV: o cliente digita o cartão na página do próprio MP (init_point).
import { createHmac, timingSafeEqual } from "node:crypto";
import { PLANS, type PlanCode, planLabel } from "@/packages/domain/src/plans";

const MP_API = "https://api.mercadopago.com";
const TIMEOUT_MS = 10_000;

export const mpConfigurado = () => Boolean(process.env.MERCADO_PAGO_ACCESS_TOKEN);
export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Chamada autenticada. Erros do MP viram Error em português (sem vazar corpo/token no log). */
async function mp<T = Record<string, unknown>>(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<T> {
  const token = process.env.MERCADO_PAGO_ACCESS_TOKEN;
  if (!token) throw new Error("Pagamento não configurado.");
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  if (init.idempotencyKey) headers["X-Idempotency-Key"] = init.idempotencyKey;
  const res = await fetch(`${MP_API}${path}`, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Mercado Pago respondeu ${res.status} em ${path}.`);
  return (await res.json()) as T;
}

type Checkout = { id: string; init_point: string };
const reais = (cents: number) => Math.round(cents) / 100;
// ponytail: chave por dia evita preapproval duplicado no duplo clique e ainda permite reassinar amanhã.
const chaveDoDia = (...parts: string[]) => [...parts, new Date().toISOString().slice(0, 10)].join(":");

/**
 * Assinatura mensal no cartão (preapproval). Devolve o link para o cliente autorizar. `valorCents` só para
 * a primeira mensalidade com cupom: o webhook volta a assinatura ao preço cheio quando ela é paga.
 */
export async function criarPreapproval(p: { orgId: string; plano: PlanCode; emailPagador: string; backUrl: string; valorCents?: number }): Promise<Checkout> {
  const valor = p.valorCents ?? PLANS[p.plano].monthlyCents;
  const r = await mp<Checkout>("/preapproval", {
    method: "POST",
    idempotencyKey: chaveDoDia(p.orgId, "preapproval", p.plano, String(valor)),
    body: JSON.stringify({
      reason: `Moto-OS ${planLabel(p.plano)} (mensal)`,
      external_reference: p.orgId,
      payer_email: p.emailPagador,
      auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: reais(valor), currency_id: "BRL" },
      back_url: p.backUrl,
      status: "pending",
    }),
  });
  return { id: String(r.id), init_point: r.init_point };
}

/** Anual à vista (Pix ou cartão) via Checkout Pro. */
export async function criarPreferenceAnual(p: { orgId: string; plano: PlanCode; emailPagador: string }): Promise<Checkout> {
  const base = appUrl();
  const volta = (r: string) => `${base}/settings/assinatura?retorno=${r}`;
  const r = await mp<Checkout & { sandbox_init_point?: string }>("/checkout/preferences", {
    method: "POST",
    idempotencyKey: chaveDoDia(p.orgId, "anual", p.plano),
    body: JSON.stringify({
      items: [{ title: `Moto-OS ${planLabel(p.plano)} — anual`, quantity: 1, currency_id: "BRL", unit_price: reais(PLANS[p.plano].yearlyCents) }],
      payer: { email: p.emailPagador },
      external_reference: p.orgId,
      metadata: { plano: p.plano, ciclo: "ANUAL" },
      notification_url: `${base}/api/billing/webhook`,
      back_urls: { success: volta("success"), pending: volta("pending"), failure: volta("failure") },
      auto_return: "approved",
    }),
  });
  return { id: String(r.id), init_point: r.init_point };
}

export type MpPagamento = {
  id: number | string; status: string; transaction_amount: number; currency_id?: string | null; external_reference?: string | null; date_approved?: string | null; date_created?: string; metadata?: Record<string, unknown>;
  payer?: { identification?: { type?: string | null; number?: string | null } | null } | null;
  /** Cobrança de assinatura: o MP informa de qual preapproval ela veio. */
  point_of_interaction?: { type?: string | null; transaction_data?: { subscription_id?: string | null } | null } | null;
};
export type MpPreapproval = { id: string; status: string; external_reference?: string | null; payer_email?: string; next_payment_date?: string | null };

export const obterPagamento = (id: string) => mp<MpPagamento>(`/v1/payments/${encodeURIComponent(id)}`);
export const obterPreapproval = (id: string) => mp<MpPreapproval>(`/preapproval/${encodeURIComponent(id)}`);
/** Troca o valor das próximas cobranças da assinatura (PUT /preapproval/{id}, auto_recurring.transaction_amount). */
export const atualizarValorPreapproval = (id: string, cents: number) =>
  mp<MpPreapproval>(`/preapproval/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ auto_recurring: { transaction_amount: reais(cents), currency_id: "BRL" } }) });
export const cancelarPreapproval = (id: string) => mp<MpPreapproval>(`/preapproval/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ status: "cancelled" }) });

/** Qual plano/ciclo corresponde ao valor efetivamente pago (o valor vem do MP, não do cliente). */
export function planoDoValor(cents: number): { plan: PlanCode; billingCycle: "MENSAL" | "ANUAL" } | null {
  for (const p of Object.values(PLANS)) {
    if (p.monthlyCents === cents) return { plan: p.code, billingCycle: "MENSAL" };
    if (p.yearlyCents === cents) return { plan: p.code, billingCycle: "ANUAL" };
  }
  return null;
}

/**
 * Valida `x-signature` ("ts=<unix>,v1=<hmac hex>") do webhook do MP.
 * Manifesto: `id:{data.id};request-id:{x-request-id};ts:{ts};` com HMAC-SHA256 do segredo.
 * Sem segredo configurado → RECUSA (nunca modo permissivo). `ts` pode vir em segundos ou milissegundos.
 */
export function validarAssinaturaWebhook(p: {
  xSignature: string | null | undefined;
  xRequestId: string | null | undefined;
  dataId: string | null | undefined;
  secret: string | null | undefined;
  maxIdadeSegundos: number;
  agoraMs?: number;
}): boolean {
  if (!p.secret || !p.xSignature) return false;
  const partes = Object.fromEntries(p.xSignature.split(",").map((kv) => kv.trim().split("=", 2) as [string, string]));
  const ts = partes.ts?.trim();
  const v1 = partes.v1?.trim();
  if (!ts || !v1 || !/^\d+$/.test(ts)) return false;

  // MP: data.id alfanumérico entra em minúsculas no manifesto.
  const id = /[a-z]/i.test(p.dataId ?? "") ? (p.dataId ?? "").toLowerCase() : (p.dataId ?? "");
  const manifesto = `id:${id};request-id:${p.xRequestId ?? ""};ts:${ts};`;
  const esperado = createHmac("sha256", p.secret).update(manifesto).digest("hex");
  const a = Buffer.from(esperado, "utf8");
  const b = Buffer.from(v1, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;

  // Anti-replay: um webhook válido capturado não pode ser reenviado horas depois.
  let tsSeg = Number(ts);
  if (tsSeg > 1e12) tsSeg = Math.floor(tsSeg / 1000); // veio em ms
  const agoraSeg = Math.floor((p.agoraMs ?? Date.now()) / 1000);
  return Math.abs(agoraSeg - tsSeg) <= p.maxIdadeSegundos;
}
