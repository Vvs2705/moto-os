import { cookies } from "next/headers";
import { compare } from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { redirect } from "next/navigation";
import { db } from "./db";
import { loadSessionSecret } from "./session-secret";
import { matchRecoveryCode, verifyTotp } from "./totp";

const secret = new TextEncoder().encode(loadSessionSecret());
const COOKIE = "caio_session";

export type Session = { userId: string; organizationId: string; role: string; name: string };
/** O que vai no JWT: sessão + `sv` (User.sessionVersion na emissão). Trocar senha / desligar 2FA incrementa e derruba tudo. */
export type SessionClaims = Session & { sv: number };

// `aud` separa cookie web ("web"), token de dispositivo ("device") e 2FA pendente ("2fa"): um nunca vale pelo outro.
export async function createSession(session: Session, sessionVersion = 0) {
  const token = await new SignJWT({ ...session, sv: sessionVersion })
    .setProtectedHeader({ alg: "HS256" }).setAudience("web").setIssuedAt().setExpirationTime("12h").sign(secret);
  const store = await cookies();
  store.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60*60*12 });
}
export async function destroySession() { (await cookies()).delete(COOKIE); }

/**
 * Estado "senha OK, falta o 2º fator". Cookie separado, assinado com o mesmo segredo, 5 min, restrito a /login.
 * Não é sessão: audience "2fa" e sem organizationId, então getSession/requireSession nunca o aceitam.
 * O limite de erros de código é do servidor (User.twoFactorFailedCount), não do cookie.
 */
const PENDING_COOKIE = "caio_2fa";
export type PendingTwoFactor = { userId: string };
export async function createPendingTwoFactor(p: PendingTwoFactor) {
  const token = await new SignJWT({ ...p })
    .setProtectedHeader({ alg: "HS256" }).setAudience("2fa").setIssuedAt().setExpirationTime("5m").sign(secret);
  (await cookies()).set(PENDING_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/login", maxAge: 300 });
}
export async function getPendingTwoFactor(): Promise<PendingTwoFactor | null> {
  const token = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret, { audience: "2fa" });
    if (typeof payload.userId !== "string") return null;
    return { userId: payload.userId };
  } catch { return null; }
}
export async function destroyPendingTwoFactor() { (await cookies()).delete({ name: PENDING_COOKIE, path: "/login" }); }

/** Só o cookie: assinatura, audience "web" e sem deviceId. Não consulta o banco — use getActiveSession/requireSession. */
export async function getSession(): Promise<SessionClaims | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret, { audience: "web" });
    const s = payload as unknown as SessionClaims;
    if (!s.userId || !s.organizationId || "deviceId" in payload) return null;
    return s;
  } catch { return null; }
}
/** Cookie válido + associação viva + usuário ativo + sessionVersion atual. Papel vem da associação, não do token. */
export async function getActiveSession(): Promise<Session | null> {
  const s = await getSession();
  if (!s) return null;
  const membership = await db.organizationUser.findUnique({
    where: { organizationId_userId: { organizationId: s.organizationId, userId: s.userId } },
    include: { user: true }
  });
  if (!membership?.user.active || membership.user.sessionVersion !== s.sv) return null;
  return { userId: s.userId, organizationId: s.organizationId, name: s.name, role: membership.role };
}
export async function requireSession(): Promise<Session> {
  const session = await getActiveSession();
  if (!session) redirect("/login");
  return session;
}

// --- Credenciais (compartilhado por loginAction, verifyTwoFactorAction, disableTwoFactorAction e /api/v1/auth/login) ---

export const LOCK_MAX_FAILURES = 5;
export const LOCK_MINUTES = 15;
// bcrypt de uma string aleatória: e-mail inexistente paga o mesmo compare (sem enumeração por tempo)
const DUMMY_HASH = "$2b$12$PdfN9zdpc5ukok74eHDvz..joTLBaNQRjTfUuugKpKv66xuFNvzZi";
export const isLocked = (until: Date | null | undefined) => !!until && until.getTime() > Date.now();
const lockUntil = () => new Date(Date.now() + LOCK_MINUTES * 60_000);

type CredentialUser = { id: string; passwordHash: string; active: boolean; failedLoginCount: number; lockedUntil: Date | null };
/**
 * Senha + bloqueio por conta (independe de IP/instância). false para e-mail inexistente, inativo, bloqueado ou
 * senha errada — o chamador responde sempre a mesma coisa. 5 erros → 15 min bloqueado e contador zerado.
 */
export async function checkPassword(user: CredentialUser | null | undefined, password: string): Promise<boolean> {
  const ok = await compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !user.active || isLocked(user.lockedUntil)) return false;
  if (ok) {
    if (user.failedLoginCount > 0) await db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0 } });
    return true;
  }
  const failures = user.failedLoginCount + 1;
  await db.user.update({ where: { id: user.id }, data: failures >= LOCK_MAX_FAILURES ? { failedLoginCount: 0, lockedUntil: lockUntil() } : { failedLoginCount: failures } });
  return false;
}

type TwoFactorUser = { id: string; totpSecret: string | null; totpLastStep: number | null; recoveryCodes: string[]; twoFactorFailedCount: number; twoFactorLockedUntil: Date | null };
export type SecondFactorResult = "ok" | "recovery" | "invalid" | "locked";
/**
 * 2º fator: TOTP de 6 dígitos (anti-replay: cada passo de 30 s entra uma vez, mesmo na janela ±1) ou código de
 * recuperação (uso único — "recovery" para o chamador auditar). 5 erros → 15 min bloqueado.
 */
export async function verifySecondFactor(user: TwoFactorUser, code: string): Promise<SecondFactorResult> {
  if (isLocked(user.twoFactorLockedUntil)) return "locked";
  const step = user.totpSecret ? verifyTotp(user.totpSecret, code) : null;
  if (step !== null && (user.totpLastStep === null || step > user.totpLastStep)) {
    await db.user.update({ where: { id: user.id }, data: { totpLastStep: step, twoFactorFailedCount: 0 } });
    return "ok";
  }
  const idx = matchRecoveryCode(code, user.recoveryCodes);
  if (idx >= 0) {
    await db.user.update({ where: { id: user.id }, data: { recoveryCodes: user.recoveryCodes.filter((_, i) => i !== idx), twoFactorFailedCount: 0 } });
    return "recovery";
  }
  const failures = user.twoFactorFailedCount + 1;
  const locked = failures >= LOCK_MAX_FAILURES;
  await db.user.update({ where: { id: user.id }, data: locked ? { twoFactorFailedCount: 0, twoFactorLockedUntil: lockUntil() } : { twoFactorFailedCount: failures } });
  return locked ? "locked" : "invalid";
}

/** IP do último salto de X-Forwarded-For (o que o proxy da frente realmente viu), só para auditoria. */
export function clientIp(h: Headers): string | undefined {
  const hops = (h.get("x-forwarded-for") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  return hops.at(-1) ?? h.get("x-real-ip")?.trim() ?? undefined;
}

const permissions: Record<string, string[]> = {
  OWNER: ["*"], MANAGER: ["customers","vehicles","quotes","orders","inventory","finance","cash","reports","audit"],
  ATTENDANT: ["customers","vehicles","quotes","orders"], MECHANIC: ["orders"], STOCK: ["inventory"],
  FINANCE: ["finance","cash","reports"], ACCOUNTANT: ["finance","reports","audit"]
};
export function assertPermission(role: string, permission: string) {
  const p = permissions[role] ?? [];
  if (!p.includes("*") && !p.includes(permission)) throw new Error("Sem permissão para esta operação.");
}
