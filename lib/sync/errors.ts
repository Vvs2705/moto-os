import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { jsonError } from "@/lib/api-auth";

/**
 * Classificação de erro da API de sync (achados MÉDIOS de 2026-09-03):
 *  - transitório (conexão, pool, timeout, deadlock, pânico do motor) → NÃO grava rejeição; o dispositivo reenvia;
 *  - validação (zod) e domínio (throw dos handlers) → rejeição definitiva com a mensagem;
 *  - texto cru do Prisma nunca chega ao cliente (vaza host do banco e caminho de arquivo).
 */
export const TRANSIENT_MESSAGE = "Erro temporário do servidor. Tente novamente.";

// SQLSTATE que o Postgres devolve quando a CONCORRÊNCIA falhou, não o dado: deadlock, serialização e
// lock_timeout. Numa query crua ($executeRaw/$queryRaw) o Prisma embrulha em P2010 com o SQLSTATE em meta.code.
const transientSqlStates = new Set(["40P01", "40001", "55P03"]);

export function isTransientDbError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // P2028 = a transação interativa estourou maxWait/timeout (banco acordando, linha travada por outro push).
    // Antes virava REJECTED definitivo e a retentativa repetia a recusa para sempre (achado ALTO A4 de 2026-10-23).
    if (error.code.startsWith("P1") || error.code === "P2024" || error.code === "P2028" || error.code === "P2034") return true;
    return error.code === "P2010" && transientSqlStates.has(String((error.meta as { code?: unknown } | undefined)?.code));
  }
  return error instanceof Prisma.PrismaClientUnknownRequestError || error instanceof Prisma.PrismaClientInitializationError || error instanceof Prisma.PrismaClientRustPanicError;
}

const knownCodes: Record<string, string> = {
  P2002: "Registro duplicado.",
  P2003: "Referência a registro inexistente.",
  P2025: "Registro não encontrado.",
};

/** Mensagem segura para o dispositivo/usuário. Para erro transitório, use TRANSIENT_MESSAGE (este só descreve rejeições). */
export function rejectionMessage(error: unknown): string {
  if (error instanceof ZodError) return `Dados inválidos: ${error.issues.map((i) => `${i.path.map(String).join(".") || "payload"}: ${i.message}`).join("; ")}`;
  if (error instanceof Prisma.PrismaClientKnownRequestError) return knownCodes[error.code] ?? "Erro ao gravar no banco de dados.";
  if (error instanceof Prisma.PrismaClientValidationError) return "Dados inválidos para o banco de dados.";
  return error instanceof Error ? error.message : String(error);
}

/** Catch de rota: 503 no transitório, mensagem mapeada no erro do Prisma, jsonError no resto (auth, zod do body). */
export function safeJsonError(error: unknown) {
  if (isTransientDbError(error)) {
    console.error("[api] erro transitório do banco", error);
    return Response.json({ error: TRANSIENT_MESSAGE }, { status: 503 });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientValidationError) {
    console.error("[api] erro do Prisma", error);
    return Response.json({ error: rejectionMessage(error) }, { status: 400 });
  }
  return jsonError(error);
}
