// Cupom de volta (30% na primeira mensalidade, uma vez por CPF/CNPJ) e calendário dos e-mails do teste
// grátis vencido. Decisão do dono, 2026-10-25. Fonte única para checkout, webhook, cron e e-mails.
import { PLANS, SUBSCRIPTION_RULES, type PlanCode } from "./plans";
import { isValidCpf } from "./portal";

export const CUPOM_VOLTA = {
  codigo: "VOLTA30",
  percentual: 30,
  /** Só no mensal: no anual somaria com os 2 meses grátis (~42% no ano). */
  ciclo: "MENSAL",
  /** Dias depois do fim do teste em que o cupom passa a valer (o 1º e-mail com ele sai nesse dia). */
  apartirDoDiaDepoisDoTeste: 3,
  /** Guarda da impressão digital (HMAC) do documento: prevenção a fraude, declarada na privacidade. */
  retencaoAnos: 5,
} as const;

/** Valor da primeira mensalidade com o cupom, em centavos (arredondado ao centavo). */
export const valorComCupomCents = (plano: PlanCode) => Math.round((PLANS[plano].monthlyCents * (100 - CUPOM_VOLTA.percentual)) / 100);

/** Qual plano tem essa primeira mensalidade com cupom (o webhook confere o valor pago). */
export function planoDoValorComCupom(cents: number): PlanCode | null {
  for (const p of Object.values(PLANS)) if (!p.contactSales && valorComCupomCents(p.code) === cents) return p.code;
  return null;
}

// ---------------------------------------------------------------- CPF / CNPJ

/** Maiúsculas e só letras/dígitos: "12.ABC.345/01DE-35" → "12ABC34501DE35". É o que entra no HMAC. */
export const normalizarDocumento = (v: string) => v.toUpperCase().replace(/[^0-9A-Z]/g, "");

/**
 * CNPJ numérico ou alfanumérico (IN RFB 2.229/2024, emitido a partir de julho de 2026): 12 posições
 * letra/dígito + 2 dígitos verificadores. Cada caractere vale (código ASCII − 48), módulo 11.
 */
export function isValidCnpj(value: string): boolean {
  const c = normalizarDocumento(value);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i += 1) soma += (c.charCodeAt(i) - 48) * ((n - 1 - i) % 8 + 2);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

export function tipoDocumento(value: string): "CPF" | "CNPJ" | null {
  const d = normalizarDocumento(value);
  if (d.length === 11 && isValidCpf(d)) return "CPF";
  if (d.length === 14 && isValidCnpj(d)) return "CNPJ";
  return null;
}

// ---------------------------------------------------------------- e-mails do teste grátis

export type LembreteTeste = "TESTE_ACABANDO" | "TESTE_VENCIDO_CUPOM" | "EXCLUSAO_7_DIAS" | "EXCLUSAO_VESPERA";

const R = SUBSCRIPTION_RULES;
/** Início de cada janela, em dias a partir do fim do teste. A janela vai até o início da próxima. */
export const LEMBRETES_TESTE: { tipo: LembreteTeste; dia: number; promocional: boolean }[] = [
  { tipo: "TESTE_ACABANDO", dia: -2, promocional: false },
  { tipo: "TESTE_VENCIDO_CUPOM", dia: CUPOM_VOLTA.apartirDoDiaDepoisDoTeste, promocional: true },
  { tipo: "EXCLUSAO_7_DIAS", dia: R.retentionDays - 7, promocional: false },
  { tipo: "EXCLUSAO_VESPERA", dia: R.retentionDays - 1, promocional: false },
];

const DAY = 86_400_000;

/**
 * Qual e-mail cabe hoje para um teste que acaba em `fimDoTeste`. Um por janela: se o cron perdeu dias,
 * manda o da janela atual e não acumula os anteriores (aviso velho só confunde). null = nada a mandar.
 */
export function lembreteDevido(fimDoTeste: Date, agora: Date, jaEnviados: ReadonlySet<string>): LembreteTeste | null {
  const dias = (agora.getTime() - fimDoTeste.getTime()) / DAY;
  if (dias >= R.retentionDays) return null; // já é dia de anonimizar
  for (let i = LEMBRETES_TESTE.length - 1; i >= 0; i -= 1) {
    const l = LEMBRETES_TESTE[i];
    if (dias >= l.dia) return jaEnviados.has(l.tipo) ? null : l.tipo;
  }
  return null;
}

/** Data em que a oficina em teste vencido é anonimizada (o cron roda no dia seguinte ao fim da guarda). */
export const dataExclusaoTeste = (fimDoTeste: Date) => new Date(fimDoTeste.getTime() + R.retentionDays * DAY);
