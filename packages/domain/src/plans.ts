// Planos e regras da assinatura Moto-OS (decisão do dono, 2026-09-03/04). Fonte única para web,
// e-mails, webhook do Mercado Pago e app desktop. Valores em centavos.

export type PlanCode = "ESSENCIAL" | "OFICINA" | "REDE";
export type BillingCycle = "MENSAL" | "ANUAL";

export type PlanDef = {
  code: PlanCode;
  name: string;
  monthlyCents: number;
  yearlyCents: number; // anual = 10 meses (2 grátis)
  users: number; // usuários incluídos
  devices: number; // computadores com o app instalado
  description: string;
  features: string[];
  contactSales?: boolean; // "a partir de": fecha com o comercial
};

export const PLANS: Record<PlanCode, PlanDef> = {
  ESSENCIAL: {
    code: "ESSENCIAL",
    name: "Essencial",
    monthlyCents: 9500,
    yearlyCents: 95000,
    users: 1,
    devices: 1,
    description: "Para o mecânico que trabalha sozinho.",
    features: [
      "Ordens de serviço e orçamentos ilimitados",
      "Clientes, motos, estoque e caixa",
      "App para Windows que funciona sem internet",
      "Portal do cliente com seu link",
      "Aviso no WhatsApp com recado pronto",
    ],
  },
  OFICINA: {
    code: "OFICINA",
    name: "Oficina",
    monthlyCents: 14900,
    yearlyCents: 149000,
    users: 3,
    devices: 2,
    description: "Para equipes de 2 a 5 pessoas.",
    features: [
      "Tudo do Essencial",
      "3 usuários e 2 computadores",
      "Financeiro completo com categorias e relatórios",
      "Página pública personalizada com logo",
      "Fotos da OS e natureza da peça no comprovante",
      "Verificação em duas etapas",
    ],
  },
  REDE: {
    code: "REDE",
    name: "Rede",
    monthlyCents: 29900,
    yearlyCents: 299000,
    users: 999,
    devices: 999,
    description: "Várias bancadas ou unidades. Preço a partir de.",
    features: [
      "Tudo do Oficina",
      "Usuários ilimitados e várias unidades",
      "Comissão automática por mecânico",
      "WhatsApp automático (custo da Meta repassado)",
      "Exportações",
    ],
    contactSales: true,
  },
};

/** Regras de ciclo de vida da assinatura. Dias. */
export const SUBSCRIPTION_RULES = {
  trialDays: 14, // teste sem cartão, com tudo do plano Oficina
  graceDays: 7, // vencida: aviso na tela, tudo funciona
  offlineDays: 30, // app desktop segue sem confirmar a assinatura com o servidor
  retentionDays: 90, // dados guardados após cancelar; depois anonimizados
  priceLockMonths: 12, // aumento só para novos assinantes por 12 meses
  termsVersion: "2026-09-04",
} as const;

export const planLabel = (code: string): string => PLANS[code as PlanCode]?.name ?? code;

export const subscriptionStatusLabel: Record<string, string> = {
  TRIALING: "Período de teste",
  ACTIVE: "Ativa",
  PAST_DUE: "Pagamento pendente",
  READ_ONLY: "Somente leitura",
  CANCELED: "Cancelada",
};

export const billingCycleLabel: Record<BillingCycle, string> = { MENSAL: "Mensal", ANUAL: "Anual" };

export function planPriceCents(code: PlanCode, cycle: BillingCycle): number {
  const p = PLANS[code];
  return cycle === "ANUAL" ? p.yearlyCents : p.monthlyCents;
}

export const formatBRL = (cents: number): string =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export type SubscriptionSnapshot = {
  status: string; // SubscriptionStatus do banco
  trialEndsAt?: Date | null;
  currentPeriodEnd?: Date | null;
  canceledAt?: Date | null;
};

export type SubscriptionState = {
  /** Estado efetivo calculado agora (o banco pode estar atrasado em relação ao relógio). */
  effective: "TRIALING" | "ACTIVE" | "PAST_DUE" | "READ_ONLY" | "CANCELED";
  readOnly: boolean;
  /** Dias até o próximo marco (fim do teste, fim da tolerância). */
  daysLeft: number | null;
  /** Frase curta em português para a tela. */
  message: string;
};

const DAY = 86_400_000;
const daysUntil = (d: Date, now: Date) => Math.ceil((d.getTime() - now.getTime()) / DAY);
const plural = (n: number, s: string, p: string) => (n === 1 ? s : p);

/** Regra única de leitura/escrita: vencida → tolerância de graceDays → somente leitura. Nunca apaga. */
export function subscriptionState(s: SubscriptionSnapshot, now = new Date()): SubscriptionState {
  // Cancelou com período pago em andamento: usa até o fim do que pagou; depois vira cancelada.
  if (s.canceledAt && s.status !== "CANCELED" && s.currentPeriodEnd && s.currentPeriodEnd > now) {
    return {
      effective: "ACTIVE",
      readOnly: false,
      daysLeft: daysUntil(s.currentPeriodEnd, now),
      message: `Assinatura cancelada. Você mantém o acesso até ${s.currentPeriodEnd.toLocaleDateString("pt-BR")}; depois o sistema fica somente leitura.`,
    };
  }
  if (s.status === "CANCELED" || (s.canceledAt && s.status !== "TRIALING")) {
    return {
      effective: "CANCELED",
      readOnly: true,
      daysLeft: null,
      message: "Assinatura cancelada. Seus dados ficam guardados por 90 dias e podem ser exportados.",
    };
  }
  if (s.status === "TRIALING") {
    const end = s.trialEndsAt ?? new Date(now.getTime() + SUBSCRIPTION_RULES.trialDays * DAY);
    const left = daysUntil(end, now);
    if (left > 0) {
      return { effective: "TRIALING", readOnly: false, daysLeft: left, message: `Período de teste: ${left} ${plural(left, "dia restante", "dias restantes")}.` };
    }
    const graceLeft = daysUntil(new Date(end.getTime() + SUBSCRIPTION_RULES.graceDays * DAY), now);
    if (graceLeft > 0) {
      return { effective: "PAST_DUE", readOnly: false, daysLeft: graceLeft, message: `Seu período de teste terminou. Assine em até ${graceLeft} ${plural(graceLeft, "dia", "dias")} para não perder o acesso à edição.` };
    }
    return { effective: "READ_ONLY", readOnly: true, daysLeft: 0, message: "Período de teste encerrado: o sistema está somente leitura. Assine para voltar a editar." };
  }
  // ACTIVE / PAST_DUE / READ_ONLY: manda o fim do período pago.
  const end = s.currentPeriodEnd;
  if (!end) return { effective: "ACTIVE", readOnly: false, daysLeft: null, message: "Assinatura ativa." };
  const left = daysUntil(end, now);
  if (left > 0) {
    return { effective: "ACTIVE", readOnly: false, daysLeft: left, message: `Assinatura ativa. Próxima cobrança em ${left} ${plural(left, "dia", "dias")}.` };
  }
  const graceLeft = daysUntil(new Date(end.getTime() + SUBSCRIPTION_RULES.graceDays * DAY), now);
  if (graceLeft > 0) {
    return { effective: "PAST_DUE", readOnly: false, daysLeft: graceLeft, message: `Pagamento pendente. Regularize em até ${graceLeft} ${plural(graceLeft, "dia", "dias")} para não perder o acesso à edição.` };
  }
  return { effective: "READ_ONLY", readOnly: true, daysLeft: 0, message: "Assinatura vencida: o sistema está somente leitura. Regularize o pagamento para voltar a editar." };
}
