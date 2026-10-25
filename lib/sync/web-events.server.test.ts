import { describe, expect, it, vi } from "vitest";
import type { Tx } from "./apply-event";

vi.mock("@/lib/db", () => ({ db: {} }));
const { recordWebEvents, webDeviceId, webEventError } = await import("./web-events");
const { userErrorMessage } = await import("@/packages/domain/src");

/** Mesmo fake do apply-event.server.test.ts: grava as chamadas, nada de Postgres. */
function fakeTx(responses: Record<string, unknown> = {}) {
  const calls: Array<{ model: string; op: string; args: Record<string, unknown> }> = [];
  const tx = new Proxy({} as Record<string, unknown>, {
    get: (_t, model: string) => {
      if (model === "$executeRaw" || model === "$queryRaw") return async () => 0;
      return new Proxy({} as Record<string, unknown>, {
        get: (_m, op: string) => async (args: Record<string, unknown>) => {
          calls.push({ model, op, args });
          return responses[`${model}.${op}`] ?? null;
        },
      });
    },
  }) as unknown as Tx;
  return { tx, calls };
}

describe("escrita da web como evento de sync", () => {
  it("aplica pelo handler do sync e grava SyncEvent APPLIED do dispositivo web, com autoria da sessão", async () => {
    const { tx, calls } = fakeTx();
    await recordWebEvents(tx, { organizationId: "org-1", userId: "dona" }, [
      { eventType: "CustomerCreated", entityType: "Customer", entityId: "11111111-1111-4111-8111-111111111111", operation: "CREATE", payload: { id: "11111111-1111-4111-8111-111111111111", name: "Maria", userId: "forjado" } },
    ]);
    const device = calls.find((c) => c.model === "device")!;
    expect(device.op).toBe("createMany");
    expect(device.args).toMatchObject({ skipDuplicates: true, data: [{ id: "web-org-1", organizationId: "org-1", platform: "web" }] });
    expect(calls.find((c) => c.model === "customer")?.args).toMatchObject({ data: { organizationId: "org-1", name: "Maria" } });
    const sync = calls.find((c) => c.model === "syncEvent")!.args.data as Record<string, unknown>;
    expect(sync).toMatchObject({ organizationId: "org-1", deviceId: "web-org-1", status: "APPLIED", eventType: "CustomerCreated", payload: { userId: "dona" } });
    expect(sync.idempotencyKey).toBe(`web-org-1:${sync.eventId}`);
    // a auditoria sai do applySyncEvent, dentro da mesma transação
    expect(calls.find((c) => c.model === "auditLog")?.args).toMatchObject({ data: { action: "sync.CustomerCreated", userId: "dona" } });
  });

  it("id da web não é UUID: nenhum PC consegue fazer login com ele (o login exige UUID)", () => {
    expect(webDeviceId("org-1")).not.toMatch(/^[0-9a-f-]{36}$/);
  });

  it("erro de regra chega à tela; erro do banco nunca mostra texto do Prisma", async () => {
    const { Prisma } = await import("@prisma/client");
    expect(userErrorMessage(webEventError(new Error("Estoque insuficiente: o movimento deixaria o saldo negativo.")).digest)).toMatch(/Estoque insuficiente/);
    const timeout = new Prisma.PrismaClientKnownRequestError("Transaction API error: host db.interno:5432", { code: "P2028", clientVersion: "x" });
    expect(userErrorMessage(webEventError(timeout).digest)).toBe("O servidor está ocupado agora. Tente de novo em instantes.");
    const dup = new Prisma.PrismaClientKnownRequestError("Unique constraint failed on number", { code: "P2002", clientVersion: "x" });
    expect(userErrorMessage(webEventError(dup).digest)).toBe("Registro duplicado.");
  });
});
