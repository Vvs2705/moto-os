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
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("REDIRECT"); }) }));

const membershipFindUnique = vi.fn(), userUpdate = vi.fn(), deviceFindUnique = vi.fn(), deviceUpdate = vi.fn();
vi.mock("@/lib/db", () => ({ db: {
  organizationUser: { findUnique: (...a: unknown[]) => membershipFindUnique(...a) },
  user: { update: (...a: unknown[]) => userUpdate(...a) },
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
  jar.clear();
  for (const m of [membershipFindUnique, userUpdate, deviceFindUnique, deviceUpdate]) m.mockReset();
  deviceFindUnique.mockResolvedValue({ id: "dev1", organizationId: "org1", revokedAt: null });
  deviceUpdate.mockResolvedValue({});
  userUpdate.mockResolvedValue({});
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
  const user = (over: Partial<{ failedLoginCount: number; lockedUntil: Date | null; active: boolean }> = {}) =>
    ({ id: "u1", passwordHash: hashSync("Senha@123", 4), active: over.active ?? true, failedLoginCount: over.failedLoginCount ?? 0, lockedUntil: over.lockedUntil ?? null });

  it("e-mail inexistente → false (bcrypt roda mesmo assim)", async () => {
    expect(await session.checkPassword(null, "Senha@123")).toBe(false);
    expect(userUpdate).not.toHaveBeenCalled();
  });
  it("senha errada conta; a 5ª bloqueia por 15 min e zera o contador", async () => {
    expect(await session.checkPassword(user({ failedLoginCount: 0 }), "errada")).toBe(false);
    expect(userUpdate.mock.calls[0][0].data).toEqual({ failedLoginCount: 1 });
    expect(await session.checkPassword(user({ failedLoginCount: 4 }), "errada")).toBe(false);
    const data = userUpdate.mock.calls[1][0].data as { failedLoginCount: number; lockedUntil: Date };
    expect(data.failedLoginCount).toBe(0);
    expect(data.lockedUntil.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
  });
  it("conta bloqueada recusa até a senha certa, sem mexer no contador", async () => {
    expect(await session.checkPassword(user({ lockedUntil: new Date(Date.now() + 60_000) }), "Senha@123")).toBe(false);
    expect(userUpdate).not.toHaveBeenCalled();
  });
  it("bloqueio expirado volta a aceitar e a senha certa zera as falhas", async () => {
    expect(await session.checkPassword(user({ lockedUntil: new Date(Date.now() - 1), failedLoginCount: 2 }), "Senha@123")).toBe(true);
    expect(userUpdate.mock.calls[0][0].data).toEqual({ failedLoginCount: 0 });
  });
});

describe("2º fator", () => {
  const secret = generateSecret();
  const code = () => hotp(base32Decode(secret), totpStep());
  const codes = generateRecoveryCodes();
  const user = (over: Partial<{ totpLastStep: number | null; twoFactorFailedCount: number; twoFactorLockedUntil: Date | null }> = {}) =>
    ({ id: "u1", totpSecret: secret, totpLastStep: over.totpLastStep ?? null, recoveryCodes: codes.map(hashRecoveryCode), twoFactorFailedCount: over.twoFactorFailedCount ?? 0, twoFactorLockedUntil: over.twoFactorLockedUntil ?? null });

  it("TOTP válido → ok e grava o passo; o mesmo passo de novo é replay", async () => {
    expect(await session.verifySecondFactor(user(), code())).toBe("ok");
    expect(userUpdate.mock.calls[0][0].data).toEqual({ totpLastStep: totpStep(), twoFactorFailedCount: 0 });
    expect(await session.verifySecondFactor(user({ totpLastStep: totpStep() }), code())).toBe("invalid");
  });
  it("código de recuperação → recovery e é consumido", async () => {
    expect(await session.verifySecondFactor(user(), codes[2])).toBe("recovery");
    expect((userUpdate.mock.calls[0][0].data as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(codes.length - 1);
  });
  it("5ª falha bloqueia 15 min; bloqueado recusa até o código certo", async () => {
    expect(await session.verifySecondFactor(user({ twoFactorFailedCount: 4 }), "000000")).toBe("locked");
    const data = userUpdate.mock.calls[0][0].data as { twoFactorFailedCount: number; twoFactorLockedUntil: Date };
    expect(data.twoFactorFailedCount).toBe(0);
    expect(data.twoFactorLockedUntil.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(await session.verifySecondFactor(user({ twoFactorLockedUntil: new Date(Date.now() + 60_000) }), code())).toBe("locked");
  });
});

describe("clientIp", () => {
  it("usa o último salto de X-Forwarded-For (o primeiro é escrito pelo cliente)", () => {
    expect(session.clientIp(new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("2.2.2.2");
    expect(session.clientIp(new Headers())).toBeUndefined();
  });
});
