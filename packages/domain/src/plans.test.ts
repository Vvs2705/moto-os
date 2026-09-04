import { describe, expect, it } from "vitest";
import { PLANS, SUBSCRIPTION_RULES, formatBRL, planPriceCents, subscriptionState } from "./plans";

const D = 86_400_000;
const now = new Date("2026-09-04T12:00:00Z");

describe("planos", () => {
  it("preços decididos pelo dono", () => {
    expect(planPriceCents("ESSENCIAL", "MENSAL")).toBe(9500);
    expect(planPriceCents("ESSENCIAL", "ANUAL")).toBe(95000);
    expect(planPriceCents("OFICINA", "MENSAL")).toBe(14900);
    expect(planPriceCents("REDE", "MENSAL")).toBe(29900);
    expect(formatBRL(9500)).toMatch(/95,00/);
    expect(PLANS.OFICINA.users).toBe(3);
  });
});

describe("subscriptionState: teste, tolerância, somente leitura", () => {
  it("teste em andamento libera edição e conta os dias", () => {
    const s = subscriptionState({ status: "TRIALING", trialEndsAt: new Date(now.getTime() + 5 * D) }, now);
    expect(s).toMatchObject({ effective: "TRIALING", readOnly: false, daysLeft: 5 });
  });
  it("teste vencido entra na tolerância de 7 dias ainda editável", () => {
    const s = subscriptionState({ status: "TRIALING", trialEndsAt: new Date(now.getTime() - 2 * D) }, now);
    expect(s).toMatchObject({ effective: "PAST_DUE", readOnly: false, daysLeft: SUBSCRIPTION_RULES.graceDays - 2 });
  });
  it("passou a tolerância: somente leitura, nunca apaga", () => {
    const s = subscriptionState({ status: "TRIALING", trialEndsAt: new Date(now.getTime() - 10 * D) }, now);
    expect(s).toMatchObject({ effective: "READ_ONLY", readOnly: true });
    expect(s.message).toMatch(/somente leitura/i);
  });
  it("ativa com período pago, depois pendente, depois somente leitura", () => {
    expect(subscriptionState({ status: "ACTIVE", currentPeriodEnd: new Date(now.getTime() + 20 * D) }, now).readOnly).toBe(false);
    expect(subscriptionState({ status: "ACTIVE", currentPeriodEnd: new Date(now.getTime() - 3 * D) }, now)).toMatchObject({ effective: "PAST_DUE", readOnly: false });
    expect(subscriptionState({ status: "ACTIVE", currentPeriodEnd: new Date(now.getTime() - 8 * D) }, now)).toMatchObject({ effective: "READ_ONLY", readOnly: true });
  });
  it("cancelou com período pago vigente: acesso até o fim, depois somente leitura", () => {
    const ativa = subscriptionState({ status: "ACTIVE", canceledAt: now, currentPeriodEnd: new Date(now.getTime() + 10 * D) }, now);
    expect(ativa).toMatchObject({ effective: "ACTIVE", readOnly: false, daysLeft: 10 });
    expect(ativa.message).toMatch(/mantém o acesso/);
    const depois = subscriptionState({ status: "ACTIVE", canceledAt: now, currentPeriodEnd: new Date(now.getTime() - 1 * D) }, now);
    expect(depois).toMatchObject({ effective: "CANCELED", readOnly: true });
  });
  it("cancelada é somente leitura com aviso de 90 dias", () => {
    const s = subscriptionState({ status: "CANCELED" }, now);
    expect(s.readOnly).toBe(true);
    expect(s.message).toMatch(/90 dias/);
  });
});
