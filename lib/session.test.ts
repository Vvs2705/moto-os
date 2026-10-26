import { hashSync } from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base32Decode, generateRecoveryCodes, generateSecret, hashRecoveryCode, hotp, totpStep } from "./totp";

/**
 * Achados da revisão de 2026-09-03: token de dispositivo aceito como cookie do site (mesmo segredo, sem audience),
 * papel congelado no JWT, troca de senha sem derrubar sessões, limite do 2FA no cookie do atacante e sem bloqueio
 * por conta. Aqui: audience, sessionVersion, papel da associação, bloqueio de senha e do 2º fator.
 */
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => { jar.set(n, v); },
    delete: (n: string | { name: string }) => { jar.delete(typeof n === "string" ? n : n.name); },
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => { throw new Error("REDIRECT"); }),
  notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }),
}));

/**
 * Linha do User em memória com a semântica do Postgres que importa aqui: cada UPDATE é atômico (avalia o WHERE e
 * escreve no mesmo passo) e devolve o valor já escrito. Um `await` antes de cada operação deixa as requisições
 * paralelas se intercalarem como no banco de verdade.
 */
type Row = { id: string; failedLoginCount: number; lockedUntil: Date | null; twoFactorFailedCount: number; twoFactorLockedUntil: Date | null; totpLastStep: number | null; recoveryCodes: string[] };
let row: Row;
type Where = { id: string; OR?: Record<string, unknown>[]; recoveryCodes?: { equals: string[] } };
const cond = (r: Row, c: Record<string, unknown>) => Object.entries(c).every(([k, v]) => {
  const cur = r[k as keyof Row] as unknown;
  if (v === null) return cur === null;
  const op = v as { lte?: Date; lt?: number };
  if (op.lte) return cur !== null && (cur as Date).getTime() <= op.lte.getTime();
  if (op.lt !== undefined) return cur !== null && (cur as number) < op.lt;
  return false;
});
const matches = (w: Where) => w.id === row.id && (!w.OR || w.OR.some((c) => cond(row, c))) && (!w.recoveryCodes || JSON.stringify(row.recoveryCodes) === JSON.stringify(w.recoveryCodes.equals));
const apply = (data: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(data)) (row as Record<string, unknown>)[k] = v && typeof v === "object" && "increment" in v ? (row[k as keyof Row] as number) + (v as { increment: number }).increment : v;
};
const tick = () => new Promise((r) => setImmediate(r));
const userUpdateManyAndReturn = vi.fn(async ({ where, data, select }: { where: Where; data: Record<string, unknown>; select: Record<string, true> }) => {
  await tick(); if (!matches(where)) return [];
  apply(data); return [Object.fromEntries(Object.keys(select).map((k) => [k, row[k as keyof Row]]))];
});
const userUpdateMany = vi.fn(async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
  await tick(); if (!matches(where)) return { count: 0 };
  apply(data); return { count: 1 };
});

// Limite por conta + IP (tabela RateLimit): contador em memória, atômico como o INSERT ... ON CONFLICT.
const limits = new Map<string, number>();
vi.mock("./rate-limit-db", () => ({
  hitRateLimit: async (key: string, limit: number) => { await tick(); const n = (limits.get(key) ?? 0) + 1; limits.set(key, n); return n <= limit; },
}));
const rateLimitDeleteMany = vi.fn(async ({ where }: { where: { key: string } }) => { limits.delete(where.key); return { count: 1 }; });

const membershipFindUnique = vi.fn(), userUpdate = vi.fn(), deviceFindUnique = vi.fn(), deviceUpdate = vi.fn();
vi.mock("@/lib/db", () => ({ db: {
  rateLimit: { deleteMany: (a: Parameters<typeof rateLimitDeleteMany>[0]) => rateLimitDeleteMany(a) },
  organizationUser: { findUnique: (...a: unknown[]) => membershipFindUnique(...a) },
  user: {
    update: (...a: unknown[]) => userUpdate(...a),
    updateMany: (a: Parameters<typeof userUpdateMany>[0]) => userUpdateMany(a),
    updateManyAndReturn: (a: Parameters<typeof userUpdateManyAndReturn>[0]) => userUpdateManyAndReturn(a),
  },
  device: { findUnique: (...a: unknown[]) => deviceFindUnique(...a), update: (...a: unknown[]) => deviceUpdate(...a) },
} }));

const session = await import("./session");
const { authenticateDevice, signDeviceToken } = await import("./api-auth");

const web = { userId: "u1", organizationId: "org1", role: "OWNER", name: "Ana" };
const device = { ...web, deviceId: "dev1" };
const membership = (over: Partial<{ active: boolean; sessionVersion: number; role: string }> = {}) =>
  ({ role: over.role ?? "MECHANIC", user: { active: over.active ?? true, sessionVersion: over.sessionVersion ?? 1 } });
const bearer = (token: string) => new Request("http://localhost/api/v1/sync/pull", { headers: { authorization: `Bearer ${token}` } });

beforeEach(() => {
  jar.clear(); limits.clear();
  for (const m of [membershipFindUnique, userUpdate, deviceFindUnique, deviceUpdate, userUpdateMany, userUpdateManyAndReturn]) m.mockClear();
  for (const m of [membershipFindUnique, userUpdate, deviceFindUnique, deviceUpdate]) m.mockReset();
  deviceFindUnique.mockResolvedValue({ id: "dev1", organizationId: "org1", revokedAt: null });
  deviceUpdate.mockResolvedValue({});
  row = { id: "u1", failedLoginCount: 0, lockedUntil: null, twoFactorFailedCount: 0, twoFactorLockedUntil: null, totpLastStep: null, recoveryCodes: [] };
  userUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => { await tick(); apply(data); return {}; });
});

describe("audience dos JWT", () => {
  it("cookie web válido é aceito", async () => {
    await session.createSession(web, 1);
    expect((await session.getSession())?.userId).toBe("u1");
  });
  it("token de dispositivo no cookie da sessão web é recusado", async () => {
    jar.set("caio_session", await signDeviceToken(device, 1));
    expect(await session.getSession()).toBeNull();
  });
  it("cookie 2FA pendente não vale como sessão", async () => {
    await session.createPendingTwoFactor({ userId: "u1" });
    expect((await session.getPendingTwoFactor())?.userId).toBe("u1");
    jar.set("caio_session", jar.get("caio_2fa")!);
    expect(await session.getSession()).toBeNull();
  });
  it("cookie web como Bearer da API é recusado", async () => {
    await session.createSession(web, 1);
    await expect(authenticateDevice(bearer(jar.get("caio_session")!))).rejects.toMatchObject({ status: 401 });
  });
});

describe("sessionVersion e papel", () => {
  it("web: sessionVersion divergente invalida; igual devolve o papel da associação, não o do token", async () => {
    await session.createSession(web, 1);
    membershipFindUnique.mockResolvedValue(membership({ sessionVersion: 2 }));
    expect(await session.getActiveSession()).toBeNull();
    membershipFindUnique.mockResolvedValue(membership({ sessionVersion: 1, role: "MECHANIC" }));
    expect((await session.getActiveSession())?.role).toBe("MECHANIC");
  });
  it("web: usuário inativo invalida", async () => {
    await session.createSession(web, 1);
    membershipFindUnique.mockResolvedValue(membership({ active: false }));
    expect(await session.getActiveSession()).toBeNull();
  });
  it("dispositivo: sessionVersion divergente → 401; igual → papel da associação", async () => {
    const token = await signDeviceToken(device, 1);
    membershipFindUnique.mockResolvedValue(membership({ sessionVersion: 2 }));
    await expect(authenticateDevice(bearer(token))).rejects.toMatchObject({ status: 401 });
    membershipFindUnique.mockResolvedValue(membership({ sessionVersion: 1, role: "STOCK" }));
    expect((await authenticateDevice(bearer(token))).role).toBe("STOCK");
  });
  it("dispositivo revogado → 403", async () => {
    membershipFindUnique.mockResolvedValue(membership());
    deviceFindUnique.mockResolvedValue({ id: "dev1", organizationId: "org1", revokedAt: new Date() });
    await expect(authenticateDevice(bearer(await signDeviceToken(device, 1)))).rejects.toMatchObject({ status: 403 });
  });
});

describe("bloqueio por conta (senha)", () => {
  const hash = hashSync("Senha@123", 4);
  const user = (over: Partial<{ active: boolean }> = {}) => ({ id: "u1", passwordHash: hash, active: over.active ?? true });
  const lockedFor15 = (d: Date | null) => !!d && d.getTime() > Date.now() + 14 * 60_000;

  it("e-mail inexistente → false (bcrypt roda mesmo assim)", async () => {
    expect(await session.checkPassword(null, "Senha@123")).toBe(false);
    expect(userUpdateManyAndReturn).not.toHaveBeenCalled();
  });
  it("5 erros do mesmo IP travam só aquele IP: o dono entra de outro (achado MÉDIO 7)", async () => {
    expect(await session.checkPassword(user(), "errada", "6.6.6.6")).toBe(false);
    expect(row.failedLoginCount).toBe(1);
    for (let i = 0; i < 4; i++) await session.checkPassword(user(), "errada", "6.6.6.6");
    expect(await session.checkPassword(user(), "Senha@123", "6.6.6.6")).toBe(false);
    expect(row.lockedUntil).toBeNull();
    expect(await session.checkPassword(user(), "Senha@123", "1.2.3.4")).toBe(true);
    expect(row.failedLoginCount).toBe(0);
  });
  it("20 erros espalhados por IPs travam a conta inteira por 15 min e zeram o contador", async () => {
    for (let i = 0; i < 20; i++) await session.checkPassword(user(), "errada", `10.0.0.${i}`);
    expect(row.failedLoginCount).toBe(0);
    expect(lockedFor15(row.lockedUntil)).toBe(true);
    expect(await session.checkPassword(user(), "Senha@123", "1.2.3.4")).toBe(false);
  });
  it("conta bloqueada recusa até a senha certa, sem mexer no contador", async () => {
    row.lockedUntil = new Date(Date.now() + 60_000);
    expect(await session.checkPassword(user(), "Senha@123")).toBe(false);
    expect(row.failedLoginCount).toBe(0);
  });
  it("o bloqueio vem do banco, não do usuário lido no começo da requisição", async () => {
    row.lockedUntil = new Date(Date.now() + 60_000); // outra requisição travou depois da leitura
    expect(await session.checkPassword(user(), "Senha@123")).toBe(false);
  });
  it("bloqueio expirado volta a aceitar e a senha certa zera as falhas", async () => {
    row.lockedUntil = new Date(Date.now() - 1); row.failedLoginCount = 2;
    expect(await session.checkPassword(user(), "Senha@123")).toBe(true);
    expect(row.failedLoginCount).toBe(0);
  });
  it("20 senhas erradas em paralelo, de IPs diferentes, terminam com a conta bloqueada", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => session.checkPassword(user(), "errada", `10.0.1.${i}`)));
    expect(results.every((r) => r === false)).toBe(true);
    expect(lockedFor15(row.lockedUntil)).toBe(true);
    expect(await session.checkPassword(user(), "Senha@123")).toBe(false);
  });
  it("um IP testando senha em muitas contas para no teto por IP, inclusive com e-mail inexistente", async () => {
    for (let i = 0; i < session.IP_LOGIN_MAX_ATTEMPTS; i++) await session.checkPassword(i % 2 ? null : { id: `outra-${i}`, passwordHash: hash, active: true }, "errada", "6.6.6.6");
    expect(await session.checkPassword(user(), "Senha@123", "6.6.6.6")).toBe(false);
    expect(row.failedLoginCount).toBe(0); // recusado antes de tocar a conta: o dono não paga pelo ataque
    expect(await session.checkPassword(user(), "Senha@123", "1.2.3.4")).toBe(true);
  }, 20_000); // dezenas de bcrypt em sequência: no runner do CI passa perto dos 5 s padrão
  it("em rajada paralela do mesmo IP só as 5 primeiras tentativas valem: a senha certa na 6ª não entra", async () => {
    const guesses = [...Array.from({ length: 5 }, () => "errada"), "Senha@123", ...Array.from({ length: 14 }, () => "errada")];
    const results = await Promise.all(guesses.map((g) => session.checkPassword(user(), g)));
    expect(results.every((r) => r === false)).toBe(true);
  });
});

describe("2º fator", () => {
  const secret = generateSecret();
  const code = () => hotp(base32Decode(secret), totpStep());
  const codes = generateRecoveryCodes();
  const hashed = codes.map(hashRecoveryCode);
  const user = () => ({ id: "u1", totpSecret: secret, recoveryCodes: hashed });
  beforeEach(() => { row.recoveryCodes = [...hashed]; });

  it("TOTP válido → ok e grava o passo; o mesmo passo de novo é replay", async () => {
    expect(await session.verifySecondFactor(user(), code())).toBe("ok");
    expect(row.totpLastStep).toBe(totpStep());
    expect(row.twoFactorFailedCount).toBe(0);
    expect(await session.verifySecondFactor(user(), code())).toBe("invalid");
  });
  it("mesmo código em duas requisições simultâneas: só uma entra", async () => {
    const results = await Promise.all([session.verifySecondFactor(user(), code()), session.verifySecondFactor(user(), code())]);
    expect(results.filter((r) => r === "ok")).toHaveLength(1);
  });
  it("código de recuperação → recovery e é consumido; em paralelo, só um uso vale", async () => {
    expect(await session.verifySecondFactor(user(), codes[2])).toBe("recovery");
    expect(row.recoveryCodes).toHaveLength(codes.length - 1);
    row.recoveryCodes = [...hashed];
    const results = await Promise.all([session.verifySecondFactor(user(), codes[3]), session.verifySecondFactor(user(), codes[3])]);
    expect(results.filter((r) => r === "recovery")).toHaveLength(1);
  });
  it("5ª falha bloqueia 15 min; bloqueado recusa até o código certo", async () => {
    row.twoFactorFailedCount = 4;
    expect(await session.verifySecondFactor(user(), "000000")).toBe("locked");
    expect(row.twoFactorFailedCount).toBe(0);
    expect(row.twoFactorLockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(await session.verifySecondFactor(user(), code())).toBe("locked");
  });
  it("50 códigos em paralelo: no máximo 5 são avaliados e a conta fica bloqueada", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => session.verifySecondFactor(user(), String(i).padStart(6, "0"))));
    expect(results.filter((r) => r === "invalid").length).toBeLessThanOrEqual(4);
    expect(row.twoFactorLockedUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(await session.verifySecondFactor(user(), code())).toBe("locked");
  });
});

describe("RBAC das telas", () => {
  const routes = Object.keys(session.pagePermission) as (keyof typeof session.pagePermission)[];
  const allowed = (role: string) => routes.filter((r) => session.can(role, session.pagePermission[r]));

  it("mecânico só vê OS e pátio; estoquista só estoque; nenhum dos dois vê clientes ou financeiro", () => {
    expect(allowed("MECHANIC").sort()).toEqual(["/orders", "/yard"]);
    expect(allowed("STOCK")).toEqual(["/inventory"]);
    expect(allowed("FINANCE").sort()).toEqual(["/cash", "/finance", "/reports"]);
    expect(allowed("OWNER")).toEqual(routes);
    expect(allowed("DESCONHECIDO")).toEqual([]);
  });
  it("requirePage: sem permissão → 404; com permissão → sessão", async () => {
    await session.createSession(web, 1);
    membershipFindUnique.mockResolvedValue(membership({ sessionVersion: 1, role: "MECHANIC" }));
    await expect(session.requirePage("/customers")).rejects.toThrow("NOT_FOUND");
    await expect(session.requirePage("/inventory")).rejects.toThrow("NOT_FOUND");
    expect((await session.requirePage("/orders")).role).toBe("MECHANIC");
    membershipFindUnique.mockResolvedValue(membership({ sessionVersion: 1, role: "ATTENDANT" }));
    expect((await session.requirePage("/customers")).role).toBe("ATTENDANT");
  });
});

describe("clientIp", () => {
  it("usa o último salto de X-Forwarded-For (o primeiro é escrito pelo cliente)", () => {
    expect(session.clientIp(new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("2.2.2.2");
    expect(session.clientIp(new Headers())).toBeUndefined();
  });
});
