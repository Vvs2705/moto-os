"use server";
import { UserError, userError } from "@/packages/domain/src";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { requireSession } from "@/lib/session";
import { aplicarEventoCobranca, getSubscription } from "@/lib/billing";
import { appUrl, cancelarPreapproval, criarPreapproval, criarPreferenceAnual, mpConfigurado } from "@/lib/mercadopago";
import { PLANS, type PlanCode } from "@/packages/domain/src/plans";
import { CUPOM_VOLTA, valorComCupomCents } from "@/packages/domain/src/cupom";
import { oficinaElegivelAoCupom, reservarCupom, vincularAssinaturaAoCupom } from "@/lib/cupom";

const volta = (q: string) => redirect(`/settings/assinatura?${q}`);
const erro = (msg: string) => volta(`error=${encodeURIComponent(msg)}`);

/** Só o dono assina/cancela. Devolve a sessão, o e-mail do pagador e o plano pedido (validado). */
async function preparar(formData: FormData) {
  const s = await requireSession();
  if (s.role !== "OWNER") throw userError("Só o dono da oficina pode alterar a assinatura.");
  if (!mpConfigurado()) return erro("Pagamento em configuração; fale com o suporte.");
  const plano = String(formData.get("plano") ?? "") as PlanCode;
  if (!PLANS[plano] || PLANS[plano].contactSales) return erro("Plano inválido.");
  const user = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { email: true } });
  return { s, plano, email: user.email };
}

export async function assinarMensal(formData: FormData) {
  const { s, plano, email } = await preparar(formData);
  const sub = await getSubscription(s.organizationId);
  if (sub.mpPreapprovalId && sub.state.effective === "ACTIVE" && sub.billingCycle === "MENSAL") return erro("Você já tem uma assinatura mensal ativa. Cancele antes de trocar de plano.");

  // Cupom de volta: o CPF/CNPJ só serve para gerar o HMAC da reserva; não é gravado nem auditado.
  const documento = String(formData.get("documento") ?? "").trim();
  let valorCents: number | undefined;
  if (documento) {
    if (!(await oficinaElegivelAoCupom(s.organizationId))) return erro("O cupom não está disponível para esta conta.");
    try { await reservarCupom(s.organizationId, documento); }
    catch (e) { return erro(e instanceof UserError ? e.message : "Não foi possível aplicar o cupom agora."); }
    valorCents = valorComCupomCents(plano);
  }

  let checkout: { id: string; init_point: string };
  try {
    checkout = await criarPreapproval({ orgId: s.organizationId, plano, emailPagador: email, backUrl: `${appUrl()}/settings/assinatura?retorno=success`, valorCents });
  } catch { return erro("Não foi possível iniciar a assinatura agora. Tente de novo em instantes."); }

  await db.organization.update({ where: { id: s.organizationId }, data: { mpPreapprovalId: checkout.id, mpPayerEmail: email, plan: plano, billingCycle: "MENSAL" } });
  // Sempre: sem cupom a reserva fica sem assinatura e um pagamento com desconto não vale.
  await vincularAssinaturaAoCupom(s.organizationId, valorCents ? checkout.id : null);
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "billing.checkout", entity: "Organization", entityId: s.organizationId, after: { plano, ciclo: "MENSAL", preapprovalId: checkout.id, ...(valorCents ? { cupom: CUPOM_VOLTA.codigo, valorCents } : {}) } });
  redirect(checkout.init_point);
}

export async function assinarAnual(formData: FormData) {
  const { s, plano, email } = await preparar(formData);

  let checkout: { id: string; init_point: string };
  try {
    checkout = await criarPreferenceAnual({ orgId: s.organizationId, plano, emailPagador: email });
  } catch { return erro("Não foi possível iniciar o pagamento agora. Tente de novo em instantes."); }

  // O plano/ciclo definitivos entram quando o pagamento aprovado chegar pelo webhook (valor pago manda).
  await db.organization.update({ where: { id: s.organizationId }, data: { mpPayerEmail: email, plan: plano, billingCycle: "ANUAL" } });
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "billing.checkout", entity: "Organization", entityId: s.organizationId, after: { plano, ciclo: "ANUAL", preferenceId: checkout.id } });
  redirect(checkout.init_point);
}

export async function cancelarAssinatura(formData: FormData) {
  const s = await requireSession();
  if (s.role !== "OWNER") throw userError("Só o dono da oficina pode cancelar a assinatura.");
  if (formData.get("confirmar") !== "on") return erro("Marque a confirmação para cancelar.");

  const sub = await getSubscription(s.organizationId);
  if (sub.subscriptionStatus === "CANCELED") return erro("A assinatura já está cancelada.");
  if (sub.mpPreapprovalId) {
    if (!mpConfigurado()) return erro("Pagamento em configuração; fale com o suporte.");
    try { await cancelarPreapproval(sub.mpPreapprovalId); }
    catch { return erro("Não foi possível cancelar no Mercado Pago agora. Tente de novo em instantes."); }
  }
  // Mesmo caminho do webhook (CANCELED + purgeAfter + auditoria); externalId próprio para não colidir.
  await aplicarEventoCobranca({ externalId: `cancel:${s.organizationId}:${Date.now()}`, type: "preapproval", status: "cancelled", organizationId: s.organizationId, raw: { origem: "usuario", userId: s.userId } });
  volta("cancelada=1");
}
