import { bootstrapFromSnapshot, getLocalSyncSummary, readSnapshotParts, listLocalOutboxErrors, listLocalSyncConflicts, pullRemoteChanges, pushLocalOutbox, resolveLocalSyncConflict, type LocalDbExecutor, type PendingOutboxEvent, type RemoteChange, type SyncPushAck } from "../../../packages/database-local/src";
import { formatSyncIndicator, SNAPSHOT_NDJSON, type SnapshotPart, type SyncSnapshot, type SyncSummary } from "../../../packages/sync/src";
import { getDeviceToken } from "./auth";
import { uploadPendingMedia } from "./files";

// 401 = token do dispositivo invalidado (senha trocada, 2FA desligado, dispositivo revogado ou versão nova da
// sessão): só um novo login online resolve. 402 = assinatura somente leitura: a mensagem do servidor já explica.
async function apiError(res: Response, op: string): Promise<Error> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401) return new Error("Sua sessão neste computador expirou. Entre de novo online para voltar a sincronizar.");
  return new Error(body.error ?? `Falha ao ${op} (erro ${res.status} no servidor). Tentaremos de novo automaticamente.`);
}

// fetch rejeita com TypeError em inglês ("Failed to fetch") quando o servidor não responde: troca por texto de balcão.
async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error("Não foi possível falar com o servidor. Confira a internet; tentaremos de novo automaticamente.");
  }
}

export const SYNC_INTERVAL_MS = 30_000;

export function httpPushTransport(apiBaseUrl: string) {
  return {
    async push(events: PendingOutboxEvent[]): Promise<SyncPushAck[]> {
      const token = await getDeviceToken();
      if (!token) throw new Error("Este computador ainda não tem acesso ao servidor. Entre uma vez com internet para sincronizar.");
      const res = await request(`${apiBaseUrl}/api/v1/sync/push`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ events }),
      });
      if (!res.ok) {
        throw await apiError(res, "enviar as alterações");
      }
      return ((await res.json()) as { acks: SyncPushAck[] }).acks;
    },
  };
}

export function httpPullTransport(apiBaseUrl: string) {
  return {
    async pull(cursor: number): Promise<{ changes: RemoteChange[]; next_cursor: number; has_more: boolean }> {
      const token = await getDeviceToken();
      if (!token) throw new Error("Este computador ainda não tem acesso ao servidor. Entre uma vez com internet para sincronizar.");
      const res = await request(`${apiBaseUrl}/api/v1/sync/pull?cursor=${cursor}`, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) {
        throw await apiError(res, "receber as alterações");
      }
      return res.json();
    },
  };
}

// Carga inicial de PC novo (GET /api/v1/sync/snapshot). Pede o formato em lotes (NDJSON): o servidor manda a
// oficina aos pedaços e cada lote é gravado ao chegar, sem limite de tamanho. Servidor antigo responde JSON
// inteiro. 404 = servidor ainda sem a rota; 413 = servidor antigo com oficina grande demais para uma resposta
// só: nos dois casos segue só com o pull desde o início do log. Erro passageiro (rede, 5xx, carga cortada no
// meio) tenta de novo no próximo ciclo, e a carga só é marcada como feita quando chega inteira.
export function httpSnapshotTransport(apiBaseUrl: string) {
  return {
    async snapshot(): Promise<SyncSnapshot | AsyncIterable<SnapshotPart> | null> {
      const token = await getDeviceToken();
      if (!token) throw new Error("Este computador ainda não tem acesso ao servidor. Entre uma vez com internet para sincronizar.");
      const res = await request(`${apiBaseUrl}/api/v1/sync/snapshot`, { headers: { authorization: `Bearer ${token}`, accept: `${SNAPSHOT_NDJSON}, application/json` } });
      if (res.status === 404 || res.status === 413) return null;
      if (!res.ok) {
        throw await apiError(res, "baixar os dados da oficina");
      }
      if ((res.headers.get("content-type") ?? "").includes(SNAPSHOT_NDJSON) && res.body) return readSnapshotParts(res.body);
      return res.json();
    },
  };
}

export type SyncState = SyncSummary & { indicator: string; lastError: string | null; lastRunAt: string | null };

export async function readSyncState(db: LocalDbExecutor, organizationId: string, extra: { online: boolean; lastError: string | null; lastRunAt: string | null; batchTotal?: number }): Promise<SyncState> {
  const summary = await getLocalSyncSummary(db, organizationId);
  const full: SyncSummary = { ...summary, online: extra.online, batchTotal: extra.batchTotal };
  return { ...full, indicator: formatSyncIndicator(full), lastError: extra.lastError, lastRunAt: extra.lastRunAt };
}

// One sync pass: push (drain the outbox), first-run snapshot if needed, then pull other devices' changes after the cursor.
export async function syncNow(db: LocalDbExecutor, organizationId: string, deviceId: string, apiBaseUrl: string) {
  const transport = httpPushTransport(apiBaseUrl);
  let acked = 0;
  let rejected = 0;
  for (let i = 0; i < 50; i += 1) {
    const result = await pushLocalOutbox(db, organizationId, transport, { now: new Date(), limit: 100 });
    acked += result.acked;
    rejected += result.rejected;
    if (result.transportError) return { acked, rejected, pulled: 0, conflicts: 0, uploaded: 0, error: result.transportError };
    if (result.pushed === 0 || result.acked === 0) break;
  }
  try {
    // PC novo: baixa o estado atual da oficina uma vez e só então segue pelo cursor (antes ele refazia o
    // log inteiro e travava quando faltava um evento antigo).
    await bootstrapFromSnapshot(db, organizationId, httpSnapshotTransport(apiBaseUrl));
    const pulled = await pullRemoteChanges(db, organizationId, httpPullTransport(apiBaseUrl));
    const files = await uploadPendingMedia(db, organizationId, deviceId, apiBaseUrl);
    return { acked, rejected, pulled: pulled.applied, conflicts: pulled.conflicts, uploaded: files.uploaded, error: null as string | null };
  } catch (error) {
    return { acked, rejected, pulled: 0, conflicts: 0, uploaded: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

export { listLocalOutboxErrors, listLocalSyncConflicts, resolveLocalSyncConflict };
