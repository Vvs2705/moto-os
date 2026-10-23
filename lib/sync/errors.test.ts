import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("@/lib/api-auth", () => ({ jsonError: (e: unknown) => Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 }) }));
const { isTransientDbError, rejectionMessage, safeJsonError, TRANSIENT_MESSAGE } = await import("./errors");

/**
 * Achados MÉDIOS de 2026-09-03: erro passageiro do banco virava REJECTED definitivo (perda de dado) e a
 * mensagem crua do Prisma (host do banco, caminho de arquivo) chegava ao dispositivo.
 */
const known = (code: string, message = "Invalid `prisma.x()` invocation at /var/task/lib/db.ts:3 — db.internal:5432") =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: "6.14.0" });

describe("classificação de erro do sync", () => {
  it("conexão, pool, timeout e deadlock são transitórios; unique e FK não", () => {
    expect(isTransientDbError(known("P1001"))).toBe(true);
    expect(isTransientDbError(known("P1017"))).toBe(true);
    expect(isTransientDbError(known("P2024"))).toBe(true);
    expect(isTransientDbError(known("P2034"))).toBe(true);
    expect(isTransientDbError(new Prisma.PrismaClientInitializationError("Can't reach database server at db.internal:5432", "6.14.0"))).toBe(true);
    expect(isTransientDbError(new Prisma.PrismaClientUnknownRequestError("boom", { clientVersion: "6.14.0" }))).toBe(true);
    expect(isTransientDbError(known("P2028"))).toBe(true); // timeout da transação interativa
    // query crua ($executeRaw do lock): deadlock, serialização e lock_timeout chegam como P2010 + SQLSTATE
    const raw = (sqlState: string) => new Prisma.PrismaClientKnownRequestError("Raw query failed.", { code: "P2010", clientVersion: "6.14.0", meta: { code: sqlState } });
    for (const s of ["40P01", "40001", "55P03"]) expect(isTransientDbError(raw(s))).toBe(true);
    expect(isTransientDbError(raw("23505"))).toBe(false);
    expect(isTransientDbError(known("P2010"))).toBe(false);
    expect(isTransientDbError(known("P2002"))).toBe(false);
    expect(isTransientDbError(new Error("Conflito: OS está em OPEN"))).toBe(false);
  });

  it("nunca repassa o texto do Prisma; mapeia os códigos conhecidos", () => {
    expect(rejectionMessage(known("P2002"))).toBe("Registro duplicado.");
    expect(rejectionMessage(known("P2003"))).toBe("Referência a registro inexistente.");
    expect(rejectionMessage(known("P2000"))).toBe("Erro ao gravar no banco de dados.");
    for (const code of ["P2002", "P2000"]) expect(rejectionMessage(known(code))).not.toMatch(/db\.internal|\/var\/task/);
  });

  it("zod e domínio chegam com a mensagem (é o que o operador precisa ler)", () => {
    const zodError = z.object({ mimeType: z.enum(["image/png"]) }).safeParse({ mimeType: "text/html" }).error!;
    expect(rejectionMessage(zodError)).toMatch(/^Dados inválidos: mimeType: /);
    expect(rejectionMessage(new Error("Já existe um caixa aberto."))).toBe("Já existe um caixa aberto.");
  });

  it("catch de rota: 503 no transitório, 400 mapeado no Prisma, jsonError no resto", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const transient = safeJsonError(known("P1001"));
    expect(transient.status).toBe(503);
    expect((await transient.json()).error).toBe(TRANSIENT_MESSAGE);

    const dup = safeJsonError(known("P2002"));
    expect(dup.status).toBe(400);
    expect((await dup.json()).error).toBe("Registro duplicado.");

    expect((await safeJsonError(new Error("Token ausente.")).json()).error).toBe("Token ausente.");
  });
});
