import { SNAPSHOT_DEVICE_ID, snapshotTables, type SnapshotValue, type SyncSnapshot } from "../../sync/src";
import type { LocalDbExecutor } from "./bootstrap";
import { runStatements, type SqlStatement } from "./transaction";

/** `null` = servidor ainda sem a rota de carga inicial (deploy antigo): o desktop segue só com o pull. */
export type SyncSnapshotTransport = { snapshot(): Promise<SyncSnapshot | null> };

const BOOTSTRAP_KEY = "sync_bootstrap_at";

/**
 * Precisa de carga inicial quem NUNCA puxou nada: sem cursor (ou cursor 0) e sem carga feita.
 * PC que já sincroniza por cursor não refaz a carga — o estado dele vem do pull.
 */
export async function needsSnapshotBootstrap(db: LocalDbExecutor): Promise<boolean> {
  const rows = await db.select<{ key: string; value: string }>("SELECT key, value FROM app_settings WHERE key IN ('sync_cursor', ?)", [BOOTSTRAP_KEY]);
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return !byKey.has(BOOTSTRAP_KEY) && Number(byKey.get("sync_cursor") ?? 0) === 0;
}

function setting(key: string, value: string, now: string): SqlStatement {
  return { sql: "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", params: [key, value, now] };
}

/**
 * Grava a carga no SQLite. INSERT OR IGNORE: linha que já existe aqui (feita neste PC e talvez ainda
 * na fila de envio) NUNCA é sobrescrita pela cópia do servidor. Linhas, eventos cobertos e cursor
 * entram juntos numa transação só.
 * Nomes de tabela e coluna vêm só do contrato (snapshotTables), nunca do JSON recebido.
 */
export async function applySyncSnapshot(db: LocalDbExecutor, organizationId: string, snapshot: SyncSnapshot) {
  const now = new Date().toISOString();
  await db.execute("INSERT OR IGNORE INTO devices (id, organization_id, name, platform, app_version, last_seen_at, created_at) VALUES (?, ?, 'Carga inicial do servidor', 'server', 'server', ?, ?)", [SNAPSHOT_DEVICE_ID, organizationId, now, now]);

  // UMA transação para a carga inteira: se cair no meio, nada fica gravado e a próxima tentativa parte do
  // zero com uma foto nova (gravada em blocos, a 2ª foto não substituía as linhas velhas da 1ª e o cursor
  // novo pulava os eventos que as mudaram — 2º parecer de 2026-10-25).
  const statements: SqlStatement[] = [];
  let rows = 0;
  for (const def of snapshotTables) {
    const data = snapshot.tables[def.table];
    if (!data?.length) continue;
    const sync = def.kind === "entity"
      ? { organization_id: organizationId, sync_status: "SYNCED", synced_at: now, device_id: SNAPSHOT_DEVICE_ID, created_by_device_id: SNAPSHOT_DEVICE_ID }
      : { organization_id: organizationId, sync_status: "SYNCED", synced_at: now, device_id: SNAPSHOT_DEVICE_ID };
    const columns = [...def.columns, ...Object.keys(sync)];
    const sql = `INSERT OR IGNORE INTO ${def.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
    for (const row of data) {
      if (!Array.isArray(row) || row.length !== def.columns.length) throw new Error(`Carga inicial inválida em ${def.table}.`);
      const values = row.map((v: SnapshotValue) => (typeof v === "string" || typeof v === "number" || v === null ? v : null));
      statements.push({ sql, params: [...values, ...Object.values(sync)] });
      rows += 1;
    }
  }

  // Eventos já refletidos nas linhas: entram como recebidos para o pull pular (applyRemoteChanges olha sync_inbox).
  const finish = statements;
  for (const e of snapshot.covered) {
    finish.push({ sql: "INSERT OR IGNORE INTO devices (id, organization_id, name, platform, app_version, last_seen_at, created_at) VALUES (?, ?, 'Dispositivo remoto', 'unknown', 'unknown', ?, ?)", params: [e.deviceId, organizationId, now, now] });
    finish.push({ sql: "INSERT OR IGNORE INTO sync_inbox (event_id, sequence, device_id, event_type, applied_at) VALUES (?, ?, ?, ?, ?)", params: [e.id, e.sequence, e.deviceId, e.eventType, now] });
  }
  finish.push(setting("sync_cursor", String(snapshot.cursor), now), setting(BOOTSTRAP_KEY, snapshot.generatedAt, now));
  await runStatements(db, finish);
  return { rows, cursor: snapshot.cursor };
}

/** Faz a carga inicial se este PC precisa dela. Devolve null quando não precisou ou o servidor não oferece. */
export async function bootstrapFromSnapshot(db: LocalDbExecutor, organizationId: string, transport: SyncSnapshotTransport) {
  if (!(await needsSnapshotBootstrap(db))) return null;
  const snapshot = await transport.snapshot();
  if (!snapshot) return null;
  return applySyncSnapshot(db, organizationId, snapshot);
}
