// Natureza da peça aplicada — CDC art. 21 e art. 70.
//
// Art. 21: na reparação, salvo autorização em contrário do consumidor, empregam-se componentes
// e peças de reposição ORIGINAIS, adequados e novos.
// Art. 70: é crime empregar peça ou componente de reposição usado sem autorização do consumidor.
//
// Regra do produto: só peça NOVA_ORIGINAL dispensa autorização. Qualquer outra natureza (equivalente,
// recondicionada, usada) exige registro da autorização expressa do cliente na OS ou na venda de balcão,
// e isso precisa aparecer no comprovante.

export const partNatures = ["NOVA_ORIGINAL", "NOVA_EQUIVALENTE", "RECONDICIONADA", "USADA"] as const;
export type PartNature = (typeof partNatures)[number];

export const partNatureLabels: Record<PartNature, string> = {
  NOVA_ORIGINAL: "Nova original",
  NOVA_EQUIVALENTE: "Nova equivalente",
  RECONDICIONADA: "Recondicionada",
  USADA: "Usada",
};

export function isPartNature(value: unknown): value is PartNature {
  return typeof value === "string" && (partNatures as readonly string[]).includes(value);
}

// NULL/ausente = peça gravada antes desta regra existir ("não informado"). Não afirmamos
// retroativamente que era original — só peça marcada explicitamente como NOVA_ORIGINAL dispensa
// autorização. Uma linha nova sempre carrega a natureza (a UI obriga a escolha).
export function requiresPartAuthorization(nature: PartNature | null | undefined): boolean {
  return nature != null && nature !== "NOVA_ORIGINAL";
}

export type PartLike = { type?: string | null; nature?: PartNature | null };

// Só itens do tipo PART entram na conta — serviço e insumo não têm natureza de peça de reposição.
export function partsRequiringAuthorization<T extends PartLike>(items: T[]): T[] {
  return items.filter((i) => (i.type == null || i.type === "PART") && requiresPartAuthorization(i.nature));
}

const MIN_AUTHORIZATION_LENGTH = 5;

// Molde de assertWorkOrderReopen: enum + texto obrigatório, lançando Error com mensagem ao operador.
export function assertPartNatureAuthorization(items: PartLike[], authorization: string | null | undefined) {
  if (partsRequiringAuthorization(items).length === 0) return;
  if ((authorization?.trim().length ?? 0) < MIN_AUTHORIZATION_LENGTH) {
    throw new Error(
      "Há peça não original (equivalente, recondicionada ou usada). Registre a autorização expressa do cliente (art. 21 e 70 do CDC).",
    );
  }
}
