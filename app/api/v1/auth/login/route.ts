import { z } from "zod";
import { API_TOKEN_TTL_SECONDS, jsonError, signDeviceToken } from "@/lib/api-auth";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { checkPassword, clientIp, verifySecondFactor } from "@/lib/session";

const bodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  // 2º fator quando o usuário tem 2FA: código do app (6 dígitos) OU um código de recuperação
  totp: z.string().max(16).optional(),
  recoveryCode: z.string().max(16).optional(),
  device: z.object({
    id: z.string().uuid(),
    name: z.string().min(1).max(120),
    platform: z.string().min(1).max(40),
    appVersion: z.string().min(1).max(40),
  }),
});

const invalid = () => Response.json({ error: "Credenciais inválidas." }, { status: 401 });

// Online login for the desktop: validates credentials (+2FA), binds the device to the organization and returns a bearer token.
export async function POST(request: Request) {
  try {
    const body = bodySchema.parse(await request.json());
    const email = body.email.toLowerCase();
    const ip = clientIp(request.headers);
    const user = await db.user.findUnique({ where: { email }, include: { memberships: { orderBy: { id: "asc" }, include: { organization: { select: { name: true } } } } } });
    const membership = user?.memberships[0];
    const passwordOk = await checkPassword(user, body.password, ip); // sempre roda o bcrypt, mesmo sem usuário
    if (!user || !membership || !passwordOk) {
      if (user && membership) await audit({ organizationId: membership.organizationId, userId: user.id, action: "auth.login.failed", entity: "User", entityId: user.id, ip });
      return invalid();
    }

    if (user.twoFactorEnabled) {
      const code = body.totp ?? body.recoveryCode;
      if (!code) return Response.json({ error: "Informe o código da verificação em duas etapas.", code: "2fa_required" }, { status: 401 });
      const result = await verifySecondFactor(user, code);
      if (result === "invalid" || result === "locked") {
        await audit({ organizationId: membership.organizationId, userId: user.id, action: "auth.2fa.failed", entity: "User", entityId: user.id, ip });
        return Response.json({ error: "Código inválido." }, { status: 401 });
      }
      if (result === "recovery") await audit({ organizationId: membership.organizationId, userId: user.id, action: "auth.recovery_code.used", entity: "User", entityId: user.id, ip, after: { remaining: user.recoveryCodes.length - 1 } });
    }

    const existing = await db.device.findUnique({ where: { id: body.device.id } });
    // mensagem única: não confirma que o id pertence a outra oficina
    if (existing && (existing.organizationId !== membership.organizationId || existing.revokedAt)) {
      return Response.json({ error: "Dispositivo não autorizado." }, { status: 403 });
    }

    await db.device.upsert({
      where: { id: body.device.id },
      create: { id: body.device.id, organizationId: membership.organizationId, name: body.device.name, platform: body.device.platform, appVersion: body.device.appVersion },
      update: { name: body.device.name, appVersion: body.device.appVersion, lastSeenAt: new Date() },
    });

    const session = { userId: user.id, organizationId: membership.organizationId, role: membership.role, name: user.name, organizationName: membership.organization.name, deviceId: body.device.id };
    const token = await signDeviceToken(session, user.sessionVersion);
    await audit({ organizationId: membership.organizationId, userId: user.id, action: "auth.device.login", entity: "Device", entityId: body.device.id, ip, after: { name: body.device.name } });
    return Response.json({ token, expiresInSeconds: API_TOKEN_TTL_SECONDS, session });
  } catch (error) {
    return jsonError(error);
  }
}
