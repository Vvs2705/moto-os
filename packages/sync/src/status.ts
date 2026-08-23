// Exponential backoff for outbox retries: 5s, 10s, 20s ... capped at 10 minutes.
export function outboxBackoffMs(attempts: number) {
  return Math.min(5_000 * 2 ** Math.max(0, attempts - 1), 600_000);
}

export type SyncSummary = {
  online: boolean;
  pending: number;
  syncing: number;
  error: number;
  /** Total of the batch currently being pushed (pending + syncing at batch start). */
  batchTotal?: number;
  lastSyncedAt: string | null;
};

// Permanent connectivity indicator text required by the product spec.
export function formatSyncIndicator(summary: SyncSummary) {
  if (summary.error > 0) return `ERRO DE SINCRONIZAÇÃO — ${summary.error} ${summary.error === 1 ? "ITEM" : "ITENS"}`;
  if (summary.syncing > 0) {
    const total = summary.batchTotal ?? summary.syncing + summary.pending;
    return `SINCRONIZANDO — ${total - summary.syncing - summary.pending} DE ${total}`;
  }
  if (!summary.online) {
    return summary.pending === 0 ? "OFFLINE — SEM PENDÊNCIAS" : `OFFLINE — ${summary.pending} ${summary.pending === 1 ? "ALTERAÇÃO PENDENTE" : "ALTERAÇÕES PENDENTES"}`;
  }
  return summary.pending === 0 ? "ONLINE — SINCRONIZADO" : `ONLINE — ${summary.pending} ${summary.pending === 1 ? "ALTERAÇÃO PENDENTE" : "ALTERAÇÕES PENDENTES"}`;
}
