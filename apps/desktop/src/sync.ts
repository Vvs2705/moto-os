import { getLocalSyncSummary, listLocalOutboxErrors, pushLocalOutbox, type LocalDbExecutor, type PendingOutboxEvent, type SyncPushAck } from "../../../packages/database-local/src";
import { formatSyncIndicator, type SyncSummary } from "../../../packages/sync/src";
import { getDeviceToken } from "./auth";

export const SYNC_INTERVAL_MS = 30_000;

export function httpPushTransport(apiBaseUrl: string) {
  return {
    async push(events: PendingOutboxEvent[]): Promise<SyncPushAck[]> {
      const token = await getDeviceToken();
      if (!token) throw new Error("Sem token de dispositivo; faça login online.");
      const res = await fetch(`${apiBaseUrl}/api/v1/sync/push`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ events }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `push falhou (${res.status})`);
      }
      return ((await res.json()) as { acks: SyncPushAck[] }).acks;
    },
  };
}

export type SyncState = SyncSummary & { indicator: string; lastError: string | null; lastRunAt: string | null };

export async function readSyncState(db: LocalDbExecutor, organizationId: string, extra: { online: boolean; lastError: string | null; lastRunAt: string | null; batchTotal?: number }): Promise<SyncState> {
  const summary = await getLocalSyncSummary(db, organizationId);
  const full: SyncSummary = { ...summary, online: extra.online, batchTotal: extra.batchTotal };
  return { ...full, indicator: formatSyncIndicator(full), lastError: extra.lastError, lastRunAt: extra.lastRunAt };
}

// One sync pass: drains the outbox in batches until nothing is pending or a transport error occurs.
export async function syncNow(db: LocalDbExecutor, organizationId: string, apiBaseUrl: string) {
  const transport = httpPushTransport(apiBaseUrl);
  let acked = 0;
  let rejected = 0;
  for (let i = 0; i < 50; i += 1) {
    const result = await pushLocalOutbox(db, organizationId, transport, { now: new Date(), limit: 100 });
    acked += result.acked;
    rejected += result.rejected;
    if (result.transportError) return { acked, rejected, error: result.transportError };
    if (result.pushed === 0 || result.acked === 0) break;
  }
  return { acked, rejected, error: null as string | null };
}

export { listLocalOutboxErrors };
