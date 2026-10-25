import { hashSync } from "bcryptjs";
import { decodeJwt } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base32Decode, generateSecret, hotp, totpStep } from "@/lib/totp";

/**
 * CRÍTICO da revisão de 2026-09-03: o login da API (desktop) ignorava o 2FA e emitia token de 30 dias só com
 * e-mail e senha. Agora exige `totp` ou `recoveryCode` quando o usuário tem 2FA, bloqueia a conta após 5 senhas
 * erradas e o token sai com audience "device" e `sv` (sessionVersion).
 */
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
const audit = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...a) }));

const userFindUnique = vi.fn(), userUpdate = vi.fn(), userUpdateMany = vi.fn(), deviceFindUnique = vi.fn(), deviceUpsert = vi.fn();
// contadores do bloqueio no "banco": reserveAttempt soma 1 de forma condicional (UPDATE ... RETURNING)
let counters = { failedLoginCount: 0, lockedUntil: null as Date | null, twoFactorFailedCount: 0, twoFactorLockedUntil: null as Date | null };
const userUpdateManyAndReturn = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
  const [field] = Object.keys(data) as ("failedLoginCount" | "twoFactorFailedCount")[];
  const until = field === "failedLoginCount" ? counters.lockedUntil : counters.twoFactorLockedUntil;
  if (until && until.getTime() > Date.now()) return [];
  counters[field] += 1;
  return [{ [field]: counters[field] }];
});
vi.mock("@/lib/rate-limit-db", () => ({ hitRateLimit: async () => true })); // limite por IP: lib/session.test.ts
vi.mock("@/lib/db", () => ({ db: {
  rateLimit: { deleteMany: async () => ({ count: 0 }) },
  user: {
    findUnique: (...a: unknown[]) => userFindUnique(...a), update: (...a: unknown[]) => userUpdate(...a),
    updateMany: (...a: unknown[]) => userUpdateMany(...a), updateManyAndReturn: (a: { data: Record<string, unknown> }) => userUpdateManyAndReturn(a),
  },
  device: { findUnique: (...a: unknown[]) => deviceFindUnique(...a), upsert: (...a: unknown[]) => deviceUpsert(...a) },
} }));

const { POST } = await import("./route");

const SECRET = generateSecret();
const totpNow = () => hotp(base32Decode(SECRET), totpStep());
const user = (over: Record<string, unknown> = {}) => ({
  id: "u1", name: "Ana", email: "ana@oficina.com.br", passwordHash: hashSync("Senha@123", 4), active: true,
  failedLoginCount: 0, lockedUntil: null, twoFactorEnabled: true, totpSecret: SECRET, totpLastStep: null, recoveryCodes: [],
  twoFactorFailedCount: 0, twoFactorLockedUntil: null, sessionVersion: 3,
  memberships: [{ organizationId: "org1", role: "OWNER", organization: { name: "Oficina do Caio" } }],
  ...over,
});
const login = (extra: Record<string, unknown> = {}) =>
  POST(new Request("http://localhost/api/v1/auth/login", {
    method: "POST",
    headers: { "x-forwarded-for": "9.9.9.9, 10.0.0.1" },
    body: JSON.stringify({ email: "ana@oficina.com.br", password: "Senha@123", device: { id: "3f2b1c9e-6d4a-4f0b-9c1e-2a7d8e5f1b23", name: "Desktop", platform: "windows", appVersion: "0.1.0" }, ...extra }),
  }));

beforeEach(() => {
  for (const m of [userFindUnique, userUpdate, userUpdateMany, deviceFindUnique, deviceUpsert, audit]) m.mockReset();
  userUpdateManyAndReturn.mockClear();
  counters = { failedLoginCount: 0, lockedUntil: null, twoFactorFailedCount: 0, twoFactorLockedUntil: null };
  userUpdate.mockResolvedValue({}); userUpdateMany.mockResolvedValue({ count: 1 }); deviceFindUnique.mockResolvedValue(null); deviceUpsert.mockResolvedValue({}); audit.mockResolvedValue(undefined);
});

describe("POST /api/v1/auth/login", () => {
  it("com 2FA ativo e sem código → 401 code 2fa_required (senha certa não basta)", async () => {
    userFindUnique.mockResolvedValue(user());
    const res = await login();
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("2fa_required");
    expect(deviceUpsert).not.toHaveBeenCalled();
  });

  it("código errado → 401 genérico, conta a falha e audita auth.2fa.failed", async () => {
    userFindUnique.mockResolvedValue(user());
    const res = await login({ totp: "000000" });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBeUndefined();
    expect(counters.twoFactorFailedCount).toBe(1);
    expect(audit.mock.calls[0][0]).toMatchObject({ action: "auth.2fa.failed", userId: "u1", ip: "10.0.0.1" });
  });

  it("TOTP válido → token de dispositivo com audience device e sv do usuário", async () => {
    userFindUnique.mockResolvedValue(user());
    const res = await login({ totp: totpNow() });
    expect(res.status).toBe(200);
    const body = await res.json();
    const claims = decodeJwt(body.token);
    expect(claims.aud).toBe("device");
    expect(claims.sv).toBe(3);
    expect(claims.deviceId).toBe("3f2b1c9e-6d4a-4f0b-9c1e-2a7d8e5f1b23");
    expect(body.session.organizationId).toBe("org1");
    expect(audit.mock.calls.at(-1)?.[0]).toMatchObject({ action: "auth.device.login", ip: "10.0.0.1" });
  });

  it("sem 2FA entra só com a senha", async () => {
    userFindUnique.mockResolvedValue(user({ twoFactorEnabled: false, totpSecret: null }));
    expect((await login()).status).toBe(200);
  });

  it("20ª senha errada (teto da conta) bloqueia a conta 15 min; bloqueada, a senha certa recebe o mesmo 401", async () => {
    userFindUnique.mockResolvedValue(user());
    counters.failedLoginCount = 19;
    const res = await login({ password: "errada" });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Credenciais inválidas.");
    const data = userUpdate.mock.calls[0][0].data as { failedLoginCount: number; lockedUntil: Date };
    expect(data.failedLoginCount).toBe(0);
    expect(data.lockedUntil.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(audit.mock.calls[0][0]).toMatchObject({ action: "auth.login.failed", userId: "u1" });

    counters.lockedUntil = new Date(Date.now() + 60_000);
    const locked = await login();
    expect(locked.status).toBe(401);
    expect((await locked.json()).error).toBe("Credenciais inválidas.");
  });

  it("e-mail inexistente → mesmo 401, sem auditoria (nada para gravar sem organização)", async () => {
    userFindUnique.mockResolvedValue(null);
    const res = await login();
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Credenciais inválidas.");
    expect(audit).not.toHaveBeenCalled();
  });

  it("dispositivo de outra oficina ou revogado → 403 com mensagem única", async () => {
    userFindUnique.mockResolvedValue(user({ twoFactorEnabled: false }));
    deviceFindUnique.mockResolvedValue({ id: "x", organizationId: "org2", revokedAt: null });
    expect((await (await login()).json()).error).toBe("Dispositivo não autorizado.");
    deviceFindUnique.mockResolvedValue({ id: "x", organizationId: "org1", revokedAt: new Date() });
    expect((await (await login()).json()).error).toBe("Dispositivo não autorizado.");
  });
});
