// Estado da assinatura e aplicação de eventos de cobrança (webhook do Mercado Pago ou ação manual).
// Regra de leitura/escrita fica em packages/domain/src/plans.ts (subscriptionState) — aqui só banco.
import { userError } from "@/packages/domain/src";
import { Prisma, type Plan, type SubscriptionStatus } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { SUBSCRIPTION_RULES, subscriptionState, type BillingCycle, type PlanCode } from "@/packages/domain/src/plans";

const DAY = 86_400_000;
const SUB_FIELDS = {
  id: true, plan: true, subscriptionStatus: true, trialEndsAt: true, currentPeriodEnd: true, canceledAt: true,
  purgeAfter: true, mpPreapprovalId: true, mpPayerEmail: true, billingCycle: true,
} as const;

export async function getSubscription(organizationId: string) {
  const org = await db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: SUB_FIELDS });
  return { ...org, state: subscriptionState({ status: org.subscriptionStatus, trialEndsAt: org.trialEndsAt, currentPeriodEnd: org.currentPeriodEnd, canceledAt: org.canceledAt }) };
}

/** Chamar antes de toda escrita (Server Actions e push do sync). Leitura nunca é bloqueada. */
export async function assertWritable(organizationId: string) {
  const { state } = await getSubscription(organizationId);
  if (state.readOnly) throw userError("Sua assinatura está somente leitura. Regularize em Configurações > Assinatura.");
}

// ponytail: setUTCMonth transborda (31/jan + 1 → 3/mar); dá 1-3 dias a mais de prazo, nunca a menos.
const addMonths = (d: Date, n: number) => { const r = new Date(d); r.setUTCMonth(r.getUTCMonth() + n); return r; };
const maxDate = (a: Date | null | undefined, b: Date) => (a && a > b ? a : b);

export type EventoCobranca = {
  externalId: string; // único por (recurso, status): "payment:123:approved", "preapproval:abc:cancelled"
  type: "payment" | "preapproval";
  status: string; // status cru do MP
  organizationId: string;
  amountCents?: number | null;
  raw?: unknown;
  paidAt?: Date; // data do pagamento (default: agora)
  plan?: PlanCode; // deduzido do valor pago; default: plano já gravado na org
  billingCycle?: BillingCycle;
  periodEnd?: Date; // se ausente: paidAt + 1 mês (MENSAL) ou + 12 meses (ANUAL)
  // Valor ou moeda que não batem com nenhum plano: o evento é gravado e auditado, a organização não muda.
  valorDivergente?: boolean;
};

/**
 * Idempotente por BillingEvent.externalId (P2002 = já processado). Evento + atualização da organização
 * na mesma transação: ou os dois entram, ou nenhum.
 */
export async function aplicarEventoCobranca(e: EventoCobranca): Promise<{ duplicado: boolean }> {
  const now = new Date();
  try {
    await db.$transaction(async (tx) => {
      await tx.billingEvent.create({ data: { organizationId: e.organizationId, externalId: e.externalId, type: e.type, status: e.status, amountCents: e.amountCents ?? null, raw: (e.raw ?? undefined) as Prisma.InputJsonValue | undefined } });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: e.organizationId }, select: SUB_FIELDS });
      // Qualquer status: o estorno de um pagamento fora da tabela também não mexe numa assinatura em dia.
      const divergente = Boolean(e.valorDivergente) && e.type === "payment";
      const data = divergente ? null : mudanca(e, org, now);
      if (data) await tx.organization.update({ where: { id: e.organizationId }, data });
      await audit({ organizationId: e.organizationId, action: divergente ? "billing.payment.valor_divergente" : `billing.${e.type}`, entity: "Organization", entityId: e.organizationId, before: { subscriptionStatus: org.subscriptionStatus, currentPeriodEnd: org.currentPeriodEnd }, after: { externalId: e.externalId, status: e.status, ...(divergente ? { amountCents: e.amountCents ?? null } : data) } });
    });
    return { duplicado: false };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return { duplicado: true };
    throw err;
  }
}

type OrgSub = { plan: Plan; subscriptionStatus: SubscriptionStatus; currentPeriodEnd: Date | null; billingCycle: string | null };

/** Máquina de estados: o que muda na organização para cada (type, status). null = só registra o evento. */
function mudanca(e: EventoCobranca, org: OrgSub, now: Date): Prisma.OrganizationUpdateInput | null {
  const s = e.status.toLowerCase();
  if (e.type === "payment") {
    if (s === "approved") {
      const cycle: BillingCycle = e.billingCycle ?? (org.billingCycle === "ANUAL" ? "ANUAL" : "MENSAL");
      const paidAt = e.paidAt ?? now;
      const end = e.periodEnd ?? addMonths(paidAt, cycle === "ANUAL" ? 12 : 1);
      return { subscriptionStatus: "ACTIVE", currentPeriodEnd: maxDate(org.currentPeriodEnd, end), plan: e.plan ?? org.plan, billingCycle: cycle, canceledAt: null, purgeAfter: null };
    }
    if (s === "rejected" || s === "charged_back" || s === "refunded") {
      // Em teste/cancelada nada muda: virar PAST_DUE sem currentPeriodEnd liberaria acesso sem prazo.
      if (org.subscriptionStatus === "TRIALING" || org.subscriptionStatus === "CANCELED") return null;
      // Dinheiro devolvido: o período pago acaba agora e começa a tolerância (graceDays via subscriptionState).
      const end = s === "rejected" ? org.currentPeriodEnd : (org.currentPeriodEnd && org.currentPeriodEnd < now ? org.currentPeriodEnd : now);
      return { subscriptionStatus: "PAST_DUE", currentPeriodEnd: end };
    }
    return null; // pending / in_process / cancelled: aguarda o próximo evento
  }
  // preapproval
  if (s === "cancelled") {
    // Período pago em andamento: mantém ACTIVE até currentPeriodEnd (subscriptionState cuida da virada);
    // a retenção de 90 dias conta a partir do fim do período. Sem período vigente: cancela agora.
    const fim = org.currentPeriodEnd && org.currentPeriodEnd > now ? org.currentPeriodEnd : now;
    const purgeAfter = new Date(fim.getTime() + SUBSCRIPTION_RULES.retentionDays * DAY);
    if (fim > now) return { canceledAt: now, purgeAfter };
    return { subscriptionStatus: "CANCELED", canceledAt: now, purgeAfter };
  }
  return null; // pending / authorized / paused: quem libera o acesso é o pagamento aprovado
}
