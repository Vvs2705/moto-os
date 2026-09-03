import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { redirect } from "next/navigation";
import { db } from "./db";
import { loadSessionSecret } from "./session-secret";

const secret = new TextEncoder().encode(loadSessionSecret());
const COOKIE = "caio_session";

export type Session = { userId: string; organizationId: string; role: string; name: string };

export async function createSession(session: Session) {
  const token = await new SignJWT(session as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("12h").sign(secret);
  const store = await cookies();
  store.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60*60*12 });
}
export async function destroySession() { (await cookies()).delete(COOKIE); }

/**
 * Estado "senha OK, falta o 2º fator". Cookie separado, assinado com o mesmo segredo, 5 min, restrito a /login.
 * Não é sessão: não tem organizationId, então getSession/requireSession nunca o aceitam. `attempts` conta os
 * erros de código; o chamador descarta o cookie depois de poucos erros (força brute-force a repetir o login).
 */
const PENDING_COOKIE = "caio_2fa";
export type PendingTwoFactor = { userId: string; attempts: number };
export async function createPendingTwoFactor(p: PendingTwoFactor) {
  const token = await new SignJWT({ ...p, purpose: "2fa" })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("5m").sign(secret);
  (await cookies()).set(PENDING_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/login", maxAge: 300 });
}
export async function getPendingTwoFactor(): Promise<PendingTwoFactor | null> {
  const token = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret);
    if (payload.purpose !== "2fa" || typeof payload.userId !== "string") return null;
    return { userId: payload.userId, attempts: Number(payload.attempts ?? 0) };
  } catch { return null; }
}
export async function destroyPendingTwoFactor() { (await cookies()).delete({ name: PENDING_COOKIE, path: "/login" }); }

export async function getSession(): Promise<Session | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret);
    const s = payload as unknown as Session;
    if (!s.userId || !s.organizationId) return null;
    return s;
  } catch { return null; }
}
export async function requireSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  const membership = await db.organizationUser.findUnique({
    where: { organizationId_userId: { organizationId: session.organizationId, userId: session.userId } },
    include: { user: true }
  });
  if (!membership?.user.active) redirect("/login");
  return session;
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
