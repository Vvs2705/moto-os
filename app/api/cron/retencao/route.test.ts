import { beforeEach, describe, expect, it, vi } from "vitest";

// Prisma falso que registra toda chamada como "modelo.método" com o argumento; respostas por chave.
type Call = { op: string; arg: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
let calls: Call[] = [];
let answers: Record<string, unknown> = {};
const model = (name: string) => new Proxy({}, { get: (_t, method: string) => async (arg: Record<string, unknown>) => {
  const op = `${name}.${method}`;
  calls.push({ op, arg });
  return op in answers ? answers[op] : method.endsWith("Many") && method !== "findMany" ? { count: 0 } : method === "findMany" ? [] : {};
} });
const fake: Record<string, unknown> = new Proxy({}, { get: (_t, name: string) => (name === "$transaction" ? (fn: (tx: unknown) => unknown) => fn(fake) : model(name)) });
vi.mock("@/lib/db", () => ({ db: fake }));
const deleteOrganizationMedia = vi.fn(async (_id: string) => 3);
vi.mock("@/lib/media-storage", async (orig) => ({ ...(await orig<typeof import("@/lib/media-storage")>()), deleteOrganizationMedia: (id: string) => deleteOrganizationMedia(id) }));

const enviarLembretesTeste = vi.fn(async (_agora: Date) => ({ enviados: 2, falhas: 0, pulados: 1 }));
vi.mock("@/lib/lembretes", () => ({ enviarLembretesTeste: (agora: Date) => enviarLembretesTeste(agora) }));

process.env.CRON_SECRET = "cron-teste";
const { GET } = await import("./route");
const run = (auth = "Bearer cron-teste") => GET(new Request("https://moto-os.test/api/cron/retencao", { headers: { authorization: auth } }));
const find = (op: string) => calls.filter((c) => c.op === op);

beforeEach(() => { calls = []; answers = {}; deleteOrganizationMedia.mockClear(); enviarLembretesTeste.mockClear(); });

describe("GET /api/cron/retencao", () => {
  it("sem o CRON_SECRET certo → 401 e nada no banco", async () => {
    expect((await run("Bearer errado")).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("entra CANCELED com a guarda vencida e teste grátis vencido há mais de 90 dias; nada mais", async () => {
    const antes = Date.now();
    await run();
    const [cancelada, teste] = find("organization.findMany")[0].arg.where.OR;
    expect(cancelada.subscriptionStatus).toBe("CANCELED");
    expect(cancelada.purgeAfter.lt).toBeInstanceOf(Date);
    expect(teste.subscriptionStatus).toBe("TRIALING");
    // pagou (ou tentou) e o evento se perdeu/divergiu: fica para revisão manual, nunca é apagada pelo cron
    expect(teste.mpPreapprovalId).toBeNull();
    expect(teste.billingEvents).toEqual({ none: {} });
    const corte = teste.trialEndsAt.lt.getTime();
    expect(corte).toBeLessThanOrEqual(antes - 90 * 86_400_000 + 5_000);
    expect(corte).toBeGreaterThan(antes - 91 * 86_400_000);
  });

  it("apaga a mídia e anonimiza tudo que a auditoria apontou (achado MÉDIO 4)", async () => {
    answers["organization.findMany"] = [{ id: "org-1" }];
    answers["customer.updateMany"] = { count: 2 };
    answers["organizationUser.findMany"] = [{ userId: "u1" }];
    answers["user.findMany"] = [{ id: "u1" }];
    const body = await (await run()).json();

    expect(find("customer.updateMany")[0].arg.data).toMatchObject({ name: "Cliente anonimizado", document: null, phone: null, email: null, address: null });
    expect(find("vehicle.updateMany")[0].arg.data).toMatchObject({ plate: null, chassis: null, renavam: null, engineNumber: null });
    expect(find("workOrder.updateMany")[0].arg.data).toMatchObject({ complaint: null, mechanicName: null, partsAuthorization: null });
    expect(find("checklistEntry.updateMany")[0].arg.data).toEqual({ signedName: null });
    expect(find("media.deleteMany")[0].arg.where).toEqual({ organizationId: "org-1" });
    expect(find("auditLog.updateMany")[0].arg.data).toMatchObject({ before: { redigido: true }, after: { redigido: true }, ip: null });
    expect(find("billingEvent.updateMany")[0].arg.data).toEqual({ raw: { redigido: true } });
    expect(find("syncEvent.deleteMany")[0].arg.where).toEqual({ organizationId: "org-1" });
    expect(find("user.update")[0].arg.data).toMatchObject({ name: "Usuário removido", passwordHash: "!", active: false, totpSecret: null });
    expect(find("organization.update")[0].arg.data).toMatchObject({ mpPayerEmail: null, taxId: null, slug: null, publicEnabled: false, purgeAfter: null, subscriptionStatus: "CANCELED" });

    const ultimaEscrita = calls.findIndex((c) => c.op === "organization.update");
    expect(deleteOrganizationMedia).toHaveBeenCalledWith("org-1");
    expect(calls.findIndex((c) => c.op === "auditLog.create" && c.arg.data.action === "billing.purge")).toBeGreaterThan(ultimaEscrita);
    expect(body).toMatchObject({ ok: true, organizacoesAnonimizadas: 1, clientesAnonimizados: 2, usuariosAnonimizados: 1, arquivosApagados: 3 });
  });

  it("usuário que também está em outra oficina não é anonimizado", async () => {
    answers["organization.findMany"] = [{ id: "org-1" }];
    answers["organizationUser.findMany"] = [{ userId: "u1" }, { userId: "u2" }];
    answers["user.findMany"] = [{ id: "u1" }]; // u2 tem outra associação
    await run();
    expect(find("user.findMany")[0].arg.where.memberships).toEqual({ every: { organizationId: "org-1" } });
    expect(find("user.update").map((c) => c.arg.where.id)).toEqual(["u1"]);
  });

  it("Blob fora: não derruba o cron e deixa a oficina para amanhã (purgeAfter intacto, fotos não ficam órfãs)", async () => {
    answers["organization.findMany"] = [{ id: "org-1" }];
    deleteOrganizationMedia.mockRejectedValueOnce(new Error("blob fora"));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await run();
    expect(res.status).toBe(200);
    expect(find("organization.update")).toEqual([]);
    expect(find("customer.updateMany")).toEqual([]);
    err.mockRestore();
  });

  it("manda os e-mails do teste vencido e poda a guarda do cupom (5 anos usado, 30 dias reserva)", async () => {
    const res = await (await run()).json();
    expect(enviarLembretesTeste).toHaveBeenCalledOnce();
    expect(res.emails).toEqual({ enviados: 2, falhas: 0, pulados: 1 });
    const [usado, reserva] = find("couponRedemption.deleteMany")[0].arg.where.OR;
    const anos = (Date.now() - usado.confirmedAt.lt.getTime()) / (365 * 86_400_000);
    expect(Math.round(anos)).toBe(5);
    expect(reserva.confirmedAt).toBeNull();
    expect(Math.round((Date.now() - reserva.reservedAt.lt.getTime()) / 86_400_000)).toBe(30);
  });

  it("falha nos e-mails não derruba o cron (a anonimização já rodou)", async () => {
    enviarLembretesTeste.mockRejectedValueOnce(new Error("banco fora"));
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await run();
    err.mockRestore();
    expect(res.status).toBe(200);
    expect((await res.json()).emails).toEqual({ erro: true });
  });
});
