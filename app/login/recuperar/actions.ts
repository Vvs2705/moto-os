"use server";
import { hash } from "bcryptjs";
import { after } from "next/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { emailRecuperarSenha, enviarEmail } from "@/lib/email";
import { hitRateLimit } from "@/lib/rate-limit-db";
import { clientIp } from "@/lib/session";
import { hashToken } from "@/app/cadastro/verify-token";
import { passwordRejectionReason } from "@/packages/domain/src";
import { formatoTokenValido, novoTokenRecuperacao, tokenVigente } from "./reset-token";

const text = (v: FormDataEntryValue | null) => String(v ?? "").trim();
const emailSchema = z.string().email().max(254);

/**
 * Origem do link. Em produção SÓ o APP_URL: cair no cabeçalho Host deixaria quem pede a recuperação da conta
 * de outra pessoa forjar o domínio do link (Host: site-do-atacante) e receber o token quando a vítima clicasse.
 * Sem APP_URL em produção, devolve null e o e-mail não sai (fica registrado como falha na auditoria).
 */
async function baseUrl(): Promise<string | null> {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.NODE_ENV === "production") return null;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3000"}`;
}

/**
 * Pede o link de redefinição. A resposta é SEMPRE a mesma ("se existir, enviamos"): não revela se o e-mail
 * tem conta. Limite: 5 pedidos/hora por IP e 3/hora por e-mail (Postgres, vale entre instâncias). O envio
 * roda depois da resposta (after), para o tempo de resposta não denunciar que a conta existe.
 */
export async function pedirRecuperacaoAction(formData: FormData) {
  const email = text(formData.get("email")).toLowerCase();
  if (!emailSchema.safeParse(email).success) redirect("/login/recuperar?error=email");
  const ip = clientIp(await headers()) ?? "local";
  const dentroDoLimite = (await hitRateLimit(`reset:ip:${ip}`, 5, 3600)) && (await hitRateLimit(`reset:email:${hashToken(email)}`, 3, 3600));
  if (dentroDoLimite) {
    const user = await db.user.findUnique({ where: { email }, select: { id: true, name: true, active: true, memberships: { select: { organizationId: true }, take: 1 } } });
    const organizationId = user?.memberships[0]?.organizationId;
    if (user?.active && organizationId) {
      // Tudo o que só acontece com conta existente (gravar o token, montar o link, enviar) roda depois da
      // resposta: o caminho com e sem conta custa o mesmo findUnique e o tempo não denuncia o e-mail.
      const base = await baseUrl();
      after(async () => {
        if (!base) {
          await audit({ organizationId, userId: user.id, action: "email.falha", entity: "User", entityId: user.id, ip, after: { tipo: "recuperar_senha", motivo: "APP_URL não configurada" } });
          return;
        }
        const t = novoTokenRecuperacao();
        // Token novo invalida o anterior (coluna única por usuário).
        await db.user.update({ where: { id: user.id }, data: { passwordResetTokenHash: t.hash, passwordResetExpiresAt: t.expiraEm } });
        const link = `${base}/login/redefinir?token=${t.token}`;
        const r = await enviarEmail({ para: email, ...emailRecuperarSenha({ nome: user.name, link }) });
        await audit({ organizationId, userId: user.id, action: r.enviado ? "auth.password.reset_requested" : "email.falha", entity: "User", entityId: user.id, ip, after: r.enviado ? undefined : { tipo: "recuperar_senha", motivo: r.motivo } });
      });
    }
  }
  redirect("/login/recuperar?enviado=1");
}

/**
 * Grava a senha nova a partir do link. Token válido e no prazo → troca a senha, apaga o token (uso único),
 * zera o bloqueio de login, marca o e-mail como confirmado (quem abriu o link é dono da caixa) e incrementa
 * sessionVersion: toda sessão web e todo PC conectado saem. A verificação em duas etapas continua valendo.
 */
export async function redefinirSenhaAction(formData: FormData) {
  const token = text(formData.get("token"));
  const password = text(formData.get("password"));
  const confirm = text(formData.get("confirm"));
  const voltar = (codigo: string) => redirect(`/login/redefinir?token=${encodeURIComponent(token)}&error=${codigo}`);
  if (!formatoTokenValido(token)) redirect("/login/recuperar?error=token");
  if (passwordRejectionReason(password)) voltar("senha");
  if (password !== confirm) voltar("confirmacao");

  const user = await db.user.findUnique({
    where: { passwordResetTokenHash: hashToken(token) },
    select: { id: true, active: true, passwordResetExpiresAt: true, emailVerifiedAt: true, memberships: { select: { organizationId: true }, take: 1 } },
  });
  if (!user?.active || !tokenVigente(user.passwordResetExpiresAt)) redirect("/login/recuperar?error=token");

  // updateMany com o hash no filtro: dois envios simultâneos do mesmo link → só um grava.
  const passwordHash = await hash(password, 12);
  const { count } = await db.user.updateMany({
    where: { id: user.id, passwordResetTokenHash: hashToken(token) },
    data: {
      passwordHash, passwordResetTokenHash: null, passwordResetExpiresAt: null,
      failedLoginCount: 0, lockedUntil: null, sessionVersion: { increment: 1 },
      ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date(), emailVerifyTokenHash: null, emailVerifyExpiresAt: null }),
    },
  });
  if (count === 0) redirect("/login/recuperar?error=token");
  const organizationId = user.memberships[0]?.organizationId;
  if (organizationId) await audit({ organizationId, userId: user.id, action: "auth.password.reset", entity: "User", entityId: user.id, ip: clientIp(await headers()) });
  redirect("/login?ok=senha");
}
