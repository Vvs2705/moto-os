import { gzipSync } from "node:zlib";
import { Prisma } from "@prisma/client";
import { authenticateDevice } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { safeJsonError } from "@/lib/sync/errors";
import { buildSyncSnapshot, snapshotParts } from "@/lib/sync/snapshot";
import { SNAPSHOT_NDJSON, type SnapshotPart } from "@/packages/sync/src";
import type { RoleValue } from "@/packages/domain/src";

// Na Vercel o teto do plano é 60 s; no Cloud Run vale o --timeout do serviço (300 s, ver docs/DEPLOY.md).
export const maxDuration = 60;
// A transação de leitura fica aberta enquanto o PC baixa: abaixo do timeout de requisição do Cloud Run.
const STREAM_TX_TIMEOUT_MS = 280_000;

// GET /api/v1/sync/snapshot — carga inicial de um PC novo (contrato em packages/sync/src/snapshot.ts).
// Só lê; não grava nada. O desktop chama uma vez, antes do primeiro pull, e depois segue pelo cursor.
export async function GET(request: Request) {
  try {
    const session = await authenticateDevice(request);
    const role = session.role as RoleValue;
    const gzip = (request.headers.get("accept-encoding") ?? "").includes("gzip");
    if ((request.headers.get("accept") ?? "").includes(SNAPSHOT_NDJSON)) return streamSnapshot(session.organizationId, role, gzip);

    // App antigo: uma resposta JSON só, montada inteira na memória (limite prático: oficinas pequenas).
    const snapshot = await db.$transaction(
      (tx) => buildSyncSnapshot(tx, session.organizationId, role),
      // REPEATABLE READ: cursor e linhas da mesma foto do banco (ver lib/sync/snapshot.ts)
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5_000, timeout: 45_000 },
    );
    const body = JSON.stringify(snapshot);
    const headers: Record<string, string> = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
    if (gzip) return new Response(gzipSync(body), { headers: { ...headers, "content-encoding": "gzip", vary: "accept-encoding" } });
    return new Response(body, { headers });
  } catch (error) {
    return safeJsonError(error);
  }
}

/**
 * Carga em lotes: cada lote vai para a rede assim que sai do banco (uma linha NDJSON), com a mesma
 * transação REPEATABLE READ do começo ao fim. O `write` espera o PC consumir (contrapressão), então
 * o servidor nunca segura a oficina inteira na memória. Falhou no meio: a conexão é abortada SEM a
 * linha `end`, e o PC descarta a carga como incompleta.
 */
function streamSnapshot(organizationId: string, role: RoleValue, gzip: boolean) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = (part: SnapshotPart) => writer.write(encoder.encode(`${JSON.stringify(part)}\n`));

  void db
    .$transaction(async (tx) => {
      let rows = 0;
      for await (const part of snapshotParts(tx, organizationId, role)) {
        if (part.type === "rows") rows += part.rows.length;
        await send(part);
      }
      await send({ type: "end", rows });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5_000, timeout: STREAM_TX_TIMEOUT_MS })
    .then(() => writer.close())
    .catch((error: unknown) => {
      console.error("[sync/snapshot] carga interrompida", error instanceof Error ? error.message : error);
      return writer.abort(error).catch(() => undefined);
    });

  const body = gzip ? readable.pipeThrough(new CompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>) : readable;
  const headers: Record<string, string> = { "content-type": `${SNAPSHOT_NDJSON}; charset=utf-8`, "cache-control": "no-store", vary: "accept, accept-encoding" };
  if (gzip) headers["content-encoding"] = "gzip";
  return new Response(body, { headers });
}
