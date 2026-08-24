import { SignJWT, jwtVerify } from "jose";
import { db } from "./db";
import type { Session } from "./session";

/**
 * ACHADO ALTO da auditoria de 2026-08-23: com fallback silencioso, subir sem a variável
 * assinaria os JWT com um segredo público do repositório — qualquer um forjaria um token
 * de dispositivo de qualquer organização. Em produção, falha no boot.
 */
function loadSessionSecret() {
  const value = process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === "production") {
    if (!value || value.length < 32) {
      throw new Error("SESSION_SECRET ausente ou com menos de 32 caracteres — obrigatório em produção.");
    }
    return value;
  }
  return value || "dev-only-secret-change-me-please-32chars";
}

const secret = new TextEncoder().encode(loadSessionSecret());
export const API_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days: device token backing the offline login window

export type DeviceSession = Session & { deviceId: string };

export async function signDeviceToken(session: DeviceSession) {
  return new SignJWT(session as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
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

  let session: DeviceSession;
  try {
    const { payload } = await jwtVerify(token, secret);
    session = payload as unknown as DeviceSession;
  } catch {
    throw new ApiAuthError("Token inválido ou expirado.", 401);
  }
  if (!session.userId || !session.organizationId || !session.deviceId) throw new ApiAuthError("Token incompleto.", 401);

  const [membership, device] = await Promise.all([
    db.organizationUser.findUnique({ where: { organizationId_userId: { organizationId: session.organizationId, userId: session.userId } }, include: { user: true } }),
    db.device.findUnique({ where: { id: session.deviceId } }),
  ]);
  if (!membership?.user.active) throw new ApiAuthError("Usuário inativo.", 403);
  if (!device || device.organizationId !== session.organizationId || device.revokedAt) throw new ApiAuthError("Dispositivo revogado ou desconhecido.", 403);

  await db.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
  return { ...session, role: membership.role };
}

export function jsonError(error: unknown) {
  if (error instanceof ApiAuthError) return Response.json({ error: error.message }, { status: error.status });
  const message = error instanceof Error ? error.message : "Erro interno.";
  return Response.json({ error: message }, { status: 400 });
}
