import { SignJWT, jwtVerify } from "jose";
import { TRANSIENT_MESSAGE, isTransientDbError, rejectionMessage } from "@/lib/sync/errors";
import { db } from "./db";
import type { Session } from "./session";
import { loadSessionSecret } from "./session-secret";

const secret = new TextEncoder().encode(loadSessionSecret());
export const API_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days: device token backing the offline login window

export type DeviceSession = Session & { deviceId: string };

// audience "device": este token nunca vale como cookie do site (getSession exige "web"). `sv` = User.sessionVersion.
export async function signDeviceToken(session: DeviceSession, sessionVersion: number) {
  return new SignJWT({ ...session, sv: sessionVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("device")
    .setIssuedAt()
    .setExpirationTime(`${API_TOKEN_TTL_SECONDS}s`)
    .sign(secret);
}

export class ApiAuthError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// Bearer token issued by /api/v1/auth/login. organization_id always comes from the token, never from the body.
export async function authenticateDevice(request: Request): Promise<DeviceSession> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) throw new ApiAuthError("Token ausente.", 401);

  let session: DeviceSession & { sv?: number };
  try {
    const { payload } = await jwtVerify(token, secret, { audience: "device" });
    session = payload as unknown as DeviceSession & { sv?: number };
  } catch {
    throw new ApiAuthError("Token inválido ou expirado.", 401);
  }
  if (!session.userId || !session.organizationId || !session.deviceId) throw new ApiAuthError("Token incompleto.", 401);

  const [membership, device] = await Promise.all([
    db.organizationUser.findUnique({ where: { organizationId_userId: { organizationId: session.organizationId, userId: session.userId } }, include: { user: true } }),
    db.device.findUnique({ where: { id: session.deviceId } }),
  ]);
  if (!membership?.user.active) throw new ApiAuthError("Usuário inativo.", 403);
  // senha trocada / 2FA desligado depois da emissão: o dispositivo precisa entrar de novo
  if (membership.user.sessionVersion !== session.sv) throw new ApiAuthError("Token inválido ou expirado.", 401);
  if (!device || device.organizationId !== session.organizationId || device.revokedAt) throw new ApiAuthError("Dispositivo revogado ou desconhecido.", 403);

  await db.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
  return { userId: session.userId, organizationId: session.organizationId, name: session.name, deviceId: session.deviceId, role: membership.role };
}

export function jsonError(error: unknown) {
  if (error instanceof ApiAuthError) return Response.json({ error: error.message }, { status: error.status });
  // Erro transitório do banco: 503 para o dispositivo reenviar; nunca texto cru do Prisma (caminho/host).
  if (isTransientDbError(error)) return Response.json({ error: TRANSIENT_MESSAGE }, { status: 503 });
  return Response.json({ error: rejectionMessage(error) }, { status: 400 });
}
