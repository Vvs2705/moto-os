// Sentido do dinheiro por tipo de movimento de caixa. O valor gravado é assinado (positivo entra na gaveta,
// negativo sai) e o saldo esperado é a soma. Antes a web gravava o sinal que o operador digitasse: uma
// sangria de "300" SOMAVA 300 ao caixa (achado do teste de uso de 2026-11-22). Agora só a correção aceita
// os dois sentidos; os outros tipos têm sentido fixo e o sinal digitado é ignorado.
export const cashInflowTypes = ["SALE", "RECEIPT", "SUPPLY"] as const;
export const cashOutflowTypes = ["WITHDRAWAL", "EXPENSE"] as const;

export function signedCashAmountCents(type: string, amountCents: number): number {
  if ((cashOutflowTypes as readonly string[]).includes(type)) return -Math.abs(amountCents);
  if ((cashInflowTypes as readonly string[]).includes(type)) return Math.abs(amountCents);
  return amountCents; // CORRECTION: o operador diz o sentido com o sinal
}
