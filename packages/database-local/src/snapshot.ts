import { SNAPSHOT_DEVICE_ID, snapshotTables, type SnapshotPart, type SnapshotTable, type SnapshotValue, type SyncSnapshot } from "../../sync/src";
import type { LocalDbExecutor } from "./bootstrap";
import { runStatements, type SqlStatement } from "./transaction";

/**
 * `null` = servidor ainda sem a rota de carga inicial (deploy antigo): o desktop segue só com o pull.
 * A carga vem inteira (`SyncSnapshot`, servidor antigo) ou em lotes (`AsyncIterable<SnapshotPart>`).
 */
export type SyncSnapshotTransport = { snapshot(): Promise<SyncSnapshot | AsyncIterable<SnapshotPart> | null> };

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

const snapshotDevice = (organizationId: string, now: string): SqlStatement => ({
  sql: "INSERT OR IGNORE INTO devices (id, organization_id, name, platform, app_version, last_seen_at, created_at) VALUES (?, ?, 'Carga inicial do servidor', 'server', 'server', ?, ?)",
  params: [SNAPSHOT_DEVICE_ID, organizationId, now, now],
});

/**
 * Linhas de UMA tabela. Tabela e colunas vêm só do contrato (snapshotTables), nunca do JSON recebido.
 *
 * Linha que já existe aqui e foi feita NESTE PC (ou está na fila de envio) nunca é tocada. Linha que veio
 * de uma carga anterior que caiu no meio (device_id da carga e SYNCED) é substituída pela foto nova: a
 * carga em lotes grava cada lote na hora, e sem isso a 2ª tentativa deixava as linhas velhas da 1ª
 * enquanto o cursor novo pulava os eventos que as mudaram (2º parecer de 2026-10-25).
 * INSERT OR IGNORE + UPDATE OR IGNORE, e não ON CONFLICT(id): esse só trata a chave primária, e qualquer
 * outra UNIQUE (SKU, número, caixa aberto) que bata com uma linha feita neste PC derrubava o lote — o PC
 * refazia a carga a cada ciclo e nunca mais puxava nada (2º parecer do PR #31).
 */
function rowStatements(def: SnapshotTable, data: unknown, organizationId: string, now: string): SqlStatement[] {
  if (!Array.isArray(data) || data.length === 0) return [];
  const sync = def.kind === "entity"
    ? { organization_id: organizationId, sync_status: "SYNCED", synced_at: now, device_id: SNAPSHOT_DEVICE_ID, created_by_device_id: SNAPSHOT_DEVICE_ID }
    : { organization_id: organizationId, sync_status: "SYNCED", synced_at: now, device_id: SNAPSHOT_DEVICE_ID };
  const columns = [...def.columns, ...Object.keys(sync)];
  const insert = `INSERT OR IGNORE INTO ${def.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
  const updatable = columns.filter((c) => c !== "id");
  const update = `UPDATE OR IGNORE ${def.table} SET ${updatable.map((c) => `${c} = ?`).join(", ")} WHERE id = ? AND device_id = '${SNAPSHOT_DEVICE_ID}' AND sync_status = 'SYNCED'`;
  const idIndex = columns.indexOf("id");
  return data.flatMap((row: unknown) => {
    if (!Array.isArray(row) || row.length !== def.columns.length) throw new Error(`Carga inicial inválida em ${def.table}.`);
    const values = [...row.map((v: SnapshotValue) => (typeof v === "string" || typeof v === "number" || v === null ? v : null)), ...Object.values(sync)];
    return [
      { sql: insert, params: values },
      { sql: update, params: [...values.filter((_, i) => i !== idIndex), values[idIndex]] },
    ];
  });
}

/** Eventos já refletidos nas linhas entram como recebidos (applyRemoteChanges olha sync_inbox), e o cursor fecha a carga. */
function finishStatements(organizationId: string, start: Pick<SyncSnapshot, "cursor" | "covered" | "generatedAt">, now: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  for (const e of start.covered) {
    statements.push({ sql: "INSERT OR IGNORE INTO devices (id, organization_id, name, platform, app_version, last_seen_at, created_at) VALUES (?, ?, 'Dispositivo remoto', 'unknown', 'unknown', ?, ?)", params: [e.deviceId, organizationId, now, now] });
    statements.push({ sql: "INSERT OR IGNORE INTO sync_inbox (event_id, sequence, device_id, event_type, applied_at) VALUES (?, ?, ?, ?, ?)", params: [e.id, e.sequence, e.deviceId, e.eventType, now] });
  }
  statements.push(setting("sync_cursor", String(start.cursor), now), setting(BOOTSTRAP_KEY, start.generatedAt, now));
  return statements;
}

/** Carga inteira numa transação só (formato antigo, uma resposta JSON). */
export async function applySyncSnapshot(db: LocalDbExecutor, organizationId: string, snapshot: SyncSnapshot) {
  const now = new Date().toISOString();
  await db.execute(snapshotDevice(organizationId, now).sql, snapshotDevice(organizationId, now).params);
  const statements: SqlStatement[] = [];
  for (const def of snapshotTables) statements.push(...rowStatements(def, snapshot.tables[def.table], organizationId, now));
  const rows = statements.length / 2;
  await runStatements(db, [...statements, ...finishStatements(organizationId, snapshot, now)]);
  return { rows, cursor: snapshot.cursor };
}

/**
 * Carga em lotes: cada lote é gravado numa transação própria assim que chega (o PC nunca segura a
 * oficina inteira na memória nem manda tudo de uma vez para o SQLite). A carga só vale quando chega o
 * `end` com o total certo: aí, numa última transação, entram os eventos cobertos e o cursor. Se a
 * conexão cair antes, nada marca a carga como feita e o próximo ciclo baixa uma foto nova por cima.
 */
export async function applySyncSnapshotStream(db: LocalDbExecutor, organizationId: string, parts: AsyncIterable<SnapshotPart>) {
  const now = new Date().toISOString();
  const tables = new Map<string, SnapshotTable>(snapshotTables.map((t) => [t.table, t]));
  let start: Extract<SnapshotPart, { type: "start" }> | null = null;
  let rows = 0;
  for await (const part of parts) {
    if (part.type === "start") {
      if (start) throw new Error("Carga inicial inválida: começou duas vezes.");
      start = part;
      await runStatements(db, [snapshotDevice(organizationId, now)]);
    } else if (part.type === "rows") {
      if (!start) throw new Error("Carga inicial inválida: linhas antes do início.");
      const def = tables.get(part.table);
      if (!def) continue; // tabela fora do contrato: ignorada (servidor mais novo que este app)
      const statements = rowStatements(def, part.rows, organizationId, now);
      rows += statements.length / 2;
      if (statements.length) await runStatements(db, statements);
    } else if (part.type === "end") {
      if (!start) throw new Error("Carga inicial inválida: terminou sem começar.");
      if (part.rows !== rows) throw new Error(`Carga inicial incompleta: chegaram ${rows} de ${part.rows} registros. Tentaremos de novo automaticamente.`);
      await runStatements(db, finishStatements(organizationId, start, now));
      return { rows, cursor: start.cursor };
    }
  }
  throw new Error("A carga inicial foi interrompida antes do fim. Tentaremos de novo automaticamente.");
}

const isStream = (v: SyncSnapshot | AsyncIterable<SnapshotPart>): v is AsyncIterable<SnapshotPart> => Symbol.asyncIterator in v;

/** Faz a carga inicial se este PC precisa dela. Devolve null quando não precisou ou o servidor não oferece. */
export async function bootstrapFromSnapshot(db: LocalDbExecutor, organizationId: string, transport: SyncSnapshotTransport) {
  if (!(await needsSnapshotBootstrap(db))) return null;
  const snapshot = await transport.snapshot();
  if (!snapshot) return null;
  return isStream(snapshot) ? applySyncSnapshotStream(db, organizationId, snapshot) : applySyncSnapshot(db, organizationId, snapshot);
}

/** Lê a resposta NDJSON da carga em lotes, uma parte por linha, sem juntar o corpo inteiro na memória. */
export async function* readSnapshotParts(body: ReadableStream<Uint8Array>): AsyncGenerator<SnapshotPart> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      // conexão cortada no meio: o erro do navegador vem em inglês ("network error")
      const { done, value } = await reader.read().catch(() => { throw new Error("A conexão caiu durante a carga inicial. Tentaremos de novo automaticamente."); });
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) yield JSON.parse(line) as SnapshotPart;
        newline = buffer.indexOf("\n");
      }
      if (done) break;
    }
    if (buffer.trim()) yield JSON.parse(buffer) as SnapshotPart;
  } finally {
    reader.releaseLock();
  }
}
