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
