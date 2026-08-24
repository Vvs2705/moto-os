import type { LocalDbExecutor } from "./bootstrap";

export type SqlValue = string | number | null;
export type SqlStatement = { sql: string; params: SqlValue[] };

// Preferred path: the executor provides a real transaction (desktop runs it in Rust on ONE pooled connection,
// tests run BEGIN/COMMIT on node:sqlite's single connection).
// Fallback: one multi-statement execute wrapping BEGIN/COMMIT. With a connection pool this fallback can leave a
// connection mid-transaction if a statement fails, so executors backed by a pool MUST implement `transaction`.
export async function runStatements(db: LocalDbExecutor, statements: SqlStatement[]) {
  if (db.transaction) {
    await db.transaction(statements);
    return;
  }
  const sql = ["BEGIN", ...statements.map((s) => s.sql), "COMMIT"].join(";\n") + ";";
  try {
    await db.execute(sql, statements.flatMap((s) => s.params));
  } catch (error) {
    await db.execute("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

// Back-compat wrapper for callers holding parallel arrays.
export async function runAtomically(db: LocalDbExecutor, sqls: string[], params: unknown[]) {
  let offset = 0;
  const statements = sqls.map((sql) => {
    const count = (sql.match(/\?/g) ?? []).length;
    const own = params.slice(offset, offset + count) as SqlValue[];
    offset += count;
    return { sql, params: own };
  });
  await runStatements(db, statements);
}

/**
 * Precondição DENTRO da transação: se o UPDATE imediatamente anterior não alterou nenhuma linha
 * (versão otimista não bateu), este INSERT viola o CHECK de `_tx_guard` e aborta TUDO.
 * Sem isso, um UPDATE que não casa deixa o resto do lote (OS, reservas, contas, evento de sync)
 * commitado com dados obsoletos — foi um bug real encontrado em 2026-08-23.
 * Deve vir IMEDIATAMENTE após o UPDATE que se quer garantir (changes() é da última statement).
 */
export function guardChanged(): SqlStatement {
  return { sql: "INSERT INTO _tx_guard (ok) SELECT 0 WHERE (SELECT changes()) = 0", params: [] };
}
