import { NextResponse } from "next/server";
import { hashToken } from "@/app/cadastro/verify-token";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { clientIp } from "@/lib/session";

/**
 * GET /verificar-email?token=... — link do e-mail de confirmação. Compara o sha256 do token com o hash
 * guardado; válido e dentro do prazo → marca emailVerifiedAt, limpa o token (uso único) e manda para o login.
 * Inválido/expirado → /cadastro?error=token (mensagem no mapa da página). Nunca revela qual dos dois foi.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const base = process.env.APP_URL || url.origin;
  const token = url.searchParams.get("token") ?? "";
  const falha = () => NextResponse.redirect(`${base}/cadastro?error=token`);
  // base64url de 32 bytes = 43 chars; fora disso nem consulta o banco.
  if (token.length < 40 || token.length > 64) return falha();

  const user = await db.user.findUnique({
    where: { emailVerifyTokenHash: hashToken(token) },
    select: { id: true, emailVerifyExpiresAt: true, memberships: { select: { organizationId: true }, take: 1 } },
  });
  if (!user?.emailVerifyExpiresAt || user.emailVerifyExpiresAt.getTime() <= Date.now()) return falha();

  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null, emailVerifyExpiresAt: null } });
  const organizationId = user.memberships[0]?.organizationId;
  if (organizationId) await audit({ organizationId, userId: user.id, action: "auth.email.verificado", entity: "User", entityId: user.id, ip: clientIp(request.headers) });
  return NextResponse.redirect(`${base}/login?ok=email`);
}
