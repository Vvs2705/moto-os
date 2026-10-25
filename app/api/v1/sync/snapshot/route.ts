import { gzipSync } from "node:zlib";
import { Prisma } from "@prisma/client";
import { authenticateDevice } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { safeJsonError } from "@/lib/sync/errors";
import { buildSyncSnapshot } from "@/lib/sync/snapshot";
import type { RoleValue } from "@/packages/domain/src";

// Uma oficina com anos de uso passa de dezenas de milhares de linhas: a resposta vai comprimida e com folga de tempo.
export const maxDuration = 60;

// GET /api/v1/sync/snapshot — carga inicial de um PC novo (contrato em packages/sync/src/snapshot.ts).
// Só lê; não grava nada. O desktop chama uma vez, antes do primeiro pull, e depois segue pelo cursor.
export async function GET(request: Request) {
  try {
    const session = await authenticateDevice(request);
    const snapshot = await db.$transaction(
      (tx) => buildSyncSnapshot(tx, session.organizationId, session.role as RoleValue),
      // REPEATABLE READ: cursor e linhas da mesma foto do banco (ver lib/sync/snapshot.ts)
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5_000, timeout: 45_000 },
    );
    const body = JSON.stringify(snapshot);
    const headers: Record<string, string> = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
    if ((request.headers.get("accept-encoding") ?? "").includes("gzip")) {
      return new Response(gzipSync(body), { headers: { ...headers, "content-encoding": "gzip", vary: "accept-encoding" } });
    }
    return new Response(body, { headers });
  } catch (error) {
    return safeJsonError(error);
  }
}
