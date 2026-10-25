import { describe, expect, it } from "vitest";
import { hasPermission } from "@/packages/domain/src";
import { syncEventPermission } from "./sync/apply-event";
import { anonimizarCliente } from "./lgpd";

// Prisma falso: registra as escritas e devolve o mínimo que anonimizarCliente lê.
function fakeTx(rows: { media?: { id: string; mimeType: string }[]; events?: { id: string; payload: unknown }[] } = {}) {
  const writes: { op: string; arg: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const reads: Record<string, unknown> = {
    "customer.findFirst": { id: "c1", syncVersion: 3 }, "vehicle.findMany": [{ id: "v1" }], "workOrder.findMany": [{ id: "w1" }],
    "checklistEntry.findMany": [{ id: "k1" }], "media.findMany": rows.media ?? [], "syncEvent.findMany": rows.events ?? [],
  };
  const tx = new Proxy({}, { get: (_t, model: string) => new Proxy({}, { get: (_m, method: string) => async (arg: unknown) => {
    const op = `${model}.${method}`;
    if (op in reads) return reads[op];
    writes.push({ op, arg }); return { count: 1 };
  } }) });
  return { tx: tx as never, writes };
}

describe("anonimizarCliente", () => {
  it("só dono e gerente podem pedir (permissão privacy no push)", () => {
    const p = syncEventPermission({ eventType: "CustomerAnonymized", payload: { id: "c1" } })!;
    expect(p).toBe("privacy");
    expect(hasPermission("OWNER", p)).toBe(true);
    expect(hasPermission("MANAGER", p)).toBe(true);
    for (const r of ["ATTENDANT", "MECHANIC", "STOCK", "FINANCE", "ACCOUNTANT"] as const) expect(hasPermission(r, p)).toBe(false);
  });

  it("zera cliente e motos, apaga as fotos e redige o log de sync guardado", async () => {
    const { tx, writes } = fakeTx({
      media: [{ id: "m1", mimeType: "image/jpeg" }],
      events: [{ id: "s1", payload: { id: "c1", name: "Ana", document: "12345678909", phone: "11999998888" } }, { id: "s2", payload: { baseVersion: 1, patch: { plate: "ABC1D23", color: "Preta" } } }],
    });
    const { arquivos } = await anonimizarCliente(tx, "org-1", "c1");
    expect(arquivos).toEqual(["m1.jpg"]);
    const w = (op: string) => writes.filter((x) => x.op === op);
    expect(w("customer.update")[0].arg.data).toMatchObject({ name: "Cliente anonimizado", document: null, phone: null, email: null, syncVersion: 4 });
    expect(w("vehicle.updateMany")[0].arg.data).toMatchObject({ plate: null, chassis: null, renavam: null });
    expect(w("checklistEntry.updateMany")[0].arg.data).toEqual({ signedName: null });
    expect(w("media.deleteMany")[0].arg.where).toEqual({ id: { in: ["m1"] } });
    const payloads = w("syncEvent.update").map((x) => x.arg.data.payload);
    expect(payloads[0]).toEqual({ id: "c1", name: "Cliente anonimizado", document: null, phone: null });
    expect(payloads[1]).toEqual({ baseVersion: 1, patch: { plate: null, color: "Preta" } });
    expect(w("auditLog.updateMany")[0].arg.where.entityId).toEqual({ in: ["c1", "v1"] });
  });
});
