import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

// OS "em execução": só nesses status a peça sai da prateleira para a bancada. PAUSED entra porque a
// execução só está suspensa; a baixa automática ao concluir chega em QUALITY_CHECK ou já em COMPLETED.
export const consumingWorkOrderStatuses: string[] = ["APPROVED", "IN_PROGRESS", "PAUSED", "QUALITY_CHECK", "COMPLETED"];

/**
 * Trava produtos para a guarda de saldo, numa instrução só e em ordem fixa (ORDER BY id): duas transações
 * com produtos em comum nunca se travam em ordem cruzada. FOR NO KEY UPDATE serializa as saídas entre si,
 * mas é compatível com o FOR KEY SHARE que a FK de StockMovement/PartSaleItem/StockReservation pega no
 * Product — com FOR UPDATE, esse KEY SHARE de outra transação fechava o ciclo do deadlock.
 * Vale para o push do sync e para as server actions da web: as duas escrevem no mesmo ledger.
 */
export function lockProducts(tx: Tx, organizationId: string, productIds: string[]) {
  const ids = [...new Set(productIds)];
  return tx.$executeRaw`SELECT 1 FROM "Product" WHERE "organizationId" = ${organizationId} AND id = ANY(${ids}::text[]) ORDER BY id FOR NO KEY UPDATE`;
}

/** Saldo do produto: só o ledger StockMovement manda. Chame depois de lockProducts, dentro da mesma transação. */
export async function stockBalance(tx: Tx, organizationId: string, productId: string) {
  const { _sum } = await tx.stockMovement.aggregate({ _sum: { quantity: true }, where: { organizationId, productId } });
  return Number(_sum.quantity ?? 0);
}
