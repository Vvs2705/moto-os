import { cookies } from "next/headers";
import { compare } from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { notFound, redirect } from "next/navigation";
import { db } from "./db";
import { hitRateLimit } from "./rate-limit-db";
import { loadSessionSecret } from "./session-secret";
import { matchRecoveryCode, verifyTotp } from "./totp";
import { userError } from "@/packages/domain/src";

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
// Senha: 5 tentativas por conta + IP (quem erra trava a si mesmo) e um teto da conta inteira bem mais alto, só
// para ataque distribuído. Antes, 5 erros de qualquer um com o e-mail do dono travavam o dono (achado MÉDIO 7).
export const ACCOUNT_LOCK_MAX_FAILURES = 20;
/** Tentativas de senha por IP em LOCK_MINUTES, somando todas as contas (inclusive e-mail inexistente). */
export const IP_LOGIN_MAX_ATTEMPTS = 30;
// bcrypt de uma string aleatória: e-mail inexistente paga o mesmo compare (sem enumeração por tempo)
const DUMMY_HASH = "$2b$12$PdfN9zdpc5ukok74eHDvz..joTLBaNQRjTfUuugKpKv66xuFNvzZi";
const lockUntil = () => new Date(Date.now() + LOCK_MINUTES * 60_000);

const notLocked = (field: "lockedUntil" | "twoFactorLockedUntil") =>
  field === "lockedUntil" ? { OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }] } : { OR: [{ twoFactorLockedUntil: null }, { twoFactorLockedUntil: { lte: new Date() } }] };

/**
 * Reserva uma tentativa ANTES de honrar o resultado: um único UPDATE ... RETURNING soma 1 no contador, só se a
 * conta não estiver bloqueada, e devolve o valor já somado. Requisições em paralelo recebem 1, 2, 3... (o banco
 * serializa a linha), então no máximo LOCK_MAX_FAILURES tentativas valem por janela, por mais que cheguem juntas.
 * null = bloqueada agora (ou acabou de passar do limite, e aí a trava é gravada aqui mesmo).
 */
async function reserveAttempt(userId: string, kind: "password" | "2fa"): Promise<number | null> {
  const rows = kind === "password"
    ? (await db.user.updateManyAndReturn({ where: { id: userId, ...notLocked("lockedUntil") }, data: { failedLoginCount: { increment: 1 } }, select: { failedLoginCount: true } })).map((r) => r.failedLoginCount)
    : (await db.user.updateManyAndReturn({ where: { id: userId, ...notLocked("twoFactorLockedUntil") }, data: { twoFactorFailedCount: { increment: 1 } }, select: { twoFactorFailedCount: true } })).map((r) => r.twoFactorFailedCount);
  const n = rows[0];
  if (n === undefined) return null;
  if (n > maxFailures(kind)) { await lockAccount(userId, kind); return null; }
  return n;
}
const maxFailures = (kind: "password" | "2fa") => (kind === "password" ? ACCOUNT_LOCK_MAX_FAILURES : LOCK_MAX_FAILURES);
const ipKey = (userId: string, ip: string | undefined) => `login:senha:${userId}:${ip ?? "sem-ip"}`;
async function lockAccount(userId: string, kind: "password" | "2fa") {
  await db.user.update({ where: { id: userId }, data: kind === "password" ? { failedLoginCount: 0, lockedUntil: lockUntil() } : { twoFactorFailedCount: 0, twoFactorLockedUntil: lockUntil() } });
}

type CredentialUser = { id: string; passwordHash: string; active: boolean };
/**
 * Senha + bloqueio. false para e-mail inexistente, inativo, bloqueado ou senha errada — o chamador responde
 * sempre a mesma coisa. Três barreiras, todas atômicas no banco e reservadas ANTES de honrar o resultado:
 *  - IP (tabela RateLimit): 30 tentativas por 15 min somando todas as contas.
 *  - conta + IP (tabela RateLimit): 5 tentativas por 15 min. Quem chuta senha de outro IP só trava a si mesmo.
 *  - conta inteira (User.failedLoginCount): 20 erros → 15 min bloqueado para todos. Só um ataque espalhado por
 *    vários IPs chega aqui; é o preço de não deixar a força bruta distribuída livre.
 */
export async function checkPassword(user: CredentialUser | null | undefined, password: string, ip?: string): Promise<boolean> {
  const ok = await compare(password, user?.passwordHash ?? DUMMY_HASH);
  // IP inteiro, todas as contas: um IP testando UMA senha em mil contas passava pelas duas barreiras abaixo
  // (cada conta via só 1 erro). O limite do middleware é por processo; este vale entre instâncias.
  // Sem IP conhecido não há balde (um balde "sem-ip" compartilhado deixaria qualquer um travar o login de todos).
  if (ip && !(await hitRateLimit(`login:ip:${ip}`, IP_LOGIN_MAX_ATTEMPTS, LOCK_MINUTES * 60))) return false;
  if (!user || !user.active) return false;
  if (!(await hitRateLimit(ipKey(user.id, ip), LOCK_MAX_FAILURES, LOCK_MINUTES * 60))) return false;
  const attempt = await reserveAttempt(user.id, "password");
  if (attempt === null) return false;
  if (ok) {
    await db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0 } });
    await db.rateLimit.deleteMany({ where: { key: ipKey(user.id, ip) } });
    return true;
  }
  if (attempt >= ACCOUNT_LOCK_MAX_FAILURES) await lockAccount(user.id, "password");
  return false;
}

type TwoFactorUser = { id: string; totpSecret: string | null; recoveryCodes: string[] };
export type SecondFactorResult = "ok" | "recovery" | "invalid" | "locked";
/**
 * 2º fator: TOTP de 6 dígitos (anti-replay: cada passo de 30 s entra uma vez, mesmo na janela ±1) ou código de
 * recuperação (uso único — "recovery" para o chamador auditar). 5 erros → 15 min bloqueado.
 * Bloqueio, anti-replay e consumo do código de recuperação são condicionais no banco: duas requisições
 * simultâneas com o mesmo código não entram as duas.
 */
export async function verifySecondFactor(user: TwoFactorUser, code: string): Promise<SecondFactorResult> {
  const attempt = await reserveAttempt(user.id, "2fa");
  if (attempt === null) return "locked";
  const step = user.totpSecret ? verifyTotp(user.totpSecret, code) : null;
  if (step !== null) {
    const { count } = await db.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step, twoFactorFailedCount: 0 },
    });
    if (count === 1) return "ok";
  }
  const idx = matchRecoveryCode(code, user.recoveryCodes);
  if (idx >= 0) {
    // só grava se a lista ainda for a que foi lida: outro uso simultâneo (do mesmo ou de outro código) perde
    const { count } = await db.user.updateMany({
      where: { id: user.id, recoveryCodes: { equals: user.recoveryCodes } },
      data: { recoveryCodes: user.recoveryCodes.filter((_, i) => i !== idx), twoFactorFailedCount: 0 },
    });
    if (count === 1) return "recovery";
  }
  if (attempt >= LOCK_MAX_FAILURES) { await lockAccount(user.id, "2fa"); return "locked"; }
  return "invalid";
}

/** IP do último salto de X-Forwarded-For (o que o proxy da frente realmente viu), só para auditoria. */
export function clientIp(h: Headers): string | undefined {
  const hops = (h.get("x-forwarded-for") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  return hops.at(-1) ?? h.get("x-real-ip")?.trim() ?? undefined;
}

const permissions: Record<string, string[]> = {
  OWNER: ["*"], MANAGER: ["customers","vehicles","quotes","orders","inventory","finance","cash","reports","audit","privacy"],
  ATTENDANT: ["customers","vehicles","quotes","orders"], MECHANIC: ["orders"], STOCK: ["inventory"],
  FINANCE: ["finance","cash","reports"], ACCOUNTANT: ["finance","reports","audit"]
};
export function can(role: string, permission: string) {
  const p = permissions[role] ?? [];
  return p.includes("*") || p.includes(permission);
}
export function assertPermission(role: string, permission: string) {
  if (!can(role, permission)) throw userError("Sem permissão para esta operação.");
}

/** Rota da web → permissão. O menu (AppShell) e a página (requirePage) leem esta mesma tabela; rota fora dela é de todos. */
export const pagePermission = {
  "/yard": "orders", "/customers": "customers", "/vehicles": "vehicles", "/quotes": "quotes", "/orders": "orders",
  "/inventory": "inventory", "/finance": "finance", "/cash": "cash", "/reports": "reports", "/audit": "audit",
} as const;
/** Sessão + permissão da rota. Sem permissão → 404 (não confirma que a tela existe), igual à URL digitada à mão. */
export async function requirePage(route: keyof typeof pagePermission): Promise<Session> {
  const session = await requireSession();
  if (!can(session.role, pagePermission[route])) notFound();
  return session;
}
