import { compare } from "bcryptjs";
import { z } from "zod";
import { API_TOKEN_TTL_SECONDS, jsonError, signDeviceToken } from "@/lib/api-auth";
import { db } from "@/lib/db";

const bodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  device: z.object({
    id: z.string().uuid(),
    name: z.string().min(1).max(120),
    platform: z.string().min(1).max(40),
    appVersion: z.string().min(1).max(40),
  }),
});

// Online login for the desktop: validates credentials, binds the device to the organization and returns a bearer token.
export async function POST(request: Request) {
  try {
    const body = bodySchema.parse(await request.json());
    const email = body.email.toLowerCase();
    const user = await db.user.findUnique({ where: { email }, include: { memberships: true } });
    const membership = user?.memberships[0];
    if (!user || !user.active || !membership || !(await compare(body.password, user.passwordHash))) {
      return Response.json({ error: "Credenciais inválidas." }, { status: 401 });
    }

    const existing = await db.device.findUnique({ where: { id: body.device.id } });
    if (existing && existing.organizationId !== membership.organizationId) {
      return Response.json({ error: "Dispositivo pertence a outra organização." }, { status: 403 });
    }
    if (existing?.revokedAt) return Response.json({ error: "Dispositivo revogado." }, { status: 403 });

    await db.device.upsert({
      where: { id: body.device.id },
      create: { id: body.device.id, organizationId: membership.organizationId, name: body.device.name, platform: body.device.platform, appVersion: body.device.appVersion },
      update: { name: body.device.name, appVersion: body.device.appVersion, lastSeenAt: new Date() },
    });

    const session = { userId: user.id, organizationId: membership.organizationId, role: membership.role, name: user.name, deviceId: body.device.id };
    const token = await signDeviceToken(session);
    return Response.json({ token, expiresInSeconds: API_TOKEN_TTL_SECONDS, session });
  } catch (error) {
    return jsonError(error);
  }
}
