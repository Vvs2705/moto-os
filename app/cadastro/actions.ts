"use server";
import { hash } from "bcryptjs";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Plan, Prisma, Role, SubscriptionStatus } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { emailBoasVindasEPoliticas, emailConfirmacaoConta, enviarEmail } from "@/lib/email";
import { hitRateLimit } from "@/lib/rate-limit-db";
import { clientIp, createSession, requireSession } from "@/lib/session";
import { passwordRejectionReason } from "@/packages/domain/src";
import { SUBSCRIPTION_RULES } from "@/packages/domain/src/plans";
import { uniqueOrgSlug } from "./slug";
import { novoTokenVerificacao, reenvioRecente } from "./verify-token";

const text = (v: FormDataEntryValue | null) => String(v ?? "").trim();
// Só o CÓDIGO vai na URL; o texto mora no mapa ERRORS da página (nada de texto livre forjável por link).
const back = (codigo: string) => redirect(`/cadastro?error=${codigo}`);
const emailSchema = z.string().email().max(254);
const DAY = 86_400_000;

/** APP_URL em produção; em dev cai na origem da requisição (o link do e-mail precisa abrir onde o app está). */
async function baseUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3000"}`;
}

/** Falha de e-mail nunca derruba o fluxo: fica só na auditoria, sem PII além do userId. */
async function auditarFalhaEmail(organizationId: string, userId: string, tipo: string, motivo: string) {
  await audit({ organizationId, userId, action: "email.falha", entity: "User", entityId: userId, after: { tipo, motivo } });
}

export async function signupAction(formData: FormData) {
  // Honeypot: o campo "website" é invisível para humanos; bot preenche. Finge sucesso e não grava nada.
  if (text(formData.get("website"))) redirect("/login");

  const orgName = text(formData.get("orgName"));
  const name = text(formData.get("name"));
  const email = text(formData.get("email")).toLowerCase();
  // trim igual ao loginAction: senha com espaço na ponta tem de entrar depois do mesmo jeito.
  const password = text(formData.get("password"));
  const confirm = text(formData.get("confirm"));

  if (orgName.length < 2 || orgName.length > 80) return back("oficina");
  if (name.length < 2 || name.length > 80) return back("nome");
  if (!emailSchema.safeParse(email).success) return back("email");
  if (passwordRejectionReason(password)) return back("senha");
  if (password !== confirm) return back("confirmacao");
  if (formData.get("terms") !== "on") return back("termos");
  // Cada cadastro dispara 2 e-mails e cria uma oficina: 5 por hora por IP, contado no Postgres (vale entre
  // instâncias; o limite do middleware é por processo). Só conta quem passou na validação.
  const ip = clientIp(await headers());
  if (ip && !(await hitRateLimit(`cadastro:ip:${ip}`, 5, 3600))) return back("limite");

  const slug = await uniqueOrgSlug(orgName, async (s) => !!(await db.organization.findUnique({ where: { slug: s }, select: { id: true } })));
  const passwordHash = await hash(password, 12);
  const now = new Date();
  const verificacao = novoTokenVerificacao(now);
  const trialEndsAt = new Date(now.getTime() + SUBSCRIPTION_RULES.trialDays * DAY);

  // Nested create = UMA transação: grava Organization + User + OrganizationUser(OWNER) ou nada.
  // Teste começa com tudo do plano Oficina (decisão do dono); aceite dos termos registrado com versão e hora.
  const org = await db.organization
    .create({
      data: {
        name: orgName, slug,
        plan: Plan.OFICINA, subscriptionStatus: SubscriptionStatus.TRIALING, trialEndsAt,
        termsVersion: SUBSCRIPTION_RULES.termsVersion, termsAcceptedAt: now,
        memberships: { create: { role: Role.OWNER, user: { create: { name, email, passwordHash, emailVerifyTokenHash: verificacao.hash, emailVerifyExpiresAt: verificacao.expiraEm } } } },
      },
      select: { id: true, memberships: { select: { userId: true } } },
    })
    .catch((e: unknown) => {
      // ponytail: P2002 = e-mail já existe (ou slug, em corrida rara); mesma mensagem genérica para ambos (anti-enumeração).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null;
      throw e;
    });
  if (!org) return back("duplicado");

  const userId = org.memberships[0].userId;
  await audit({ organizationId: org.id, userId, action: "organization.signup", entity: "Organization", entityId: org.id, after: { slug, plan: Plan.OFICINA, trialEndsAt, termsVersion: SUBSCRIPTION_RULES.termsVersion } });

  // E-mails: confirmação (link com o token em claro; o banco só tem o hash) + boas-vindas com as regras.
  const base = await baseUrl();
  const [confirmacao, politicas] = await Promise.all([
    enviarEmail({ para: email, ...emailConfirmacaoConta({ nome: name, link: `${base}/verificar-email?token=${verificacao.token}` }) }),
    enviarEmail({ para: email, ...emailBoasVindasEPoliticas({
      nome: name, oficina: orgName, plano: "OFICINA", fimDoTeste: trialEndsAt, aceitoEm: now,
      linkTermos: `${base}/termos`, linkPrivacidade: `${base}/privacidade`, linkAssinatura: `${base}/settings/assinatura`,
    }) }),
  ]);
  if (!confirmacao.enviado) await auditarFalhaEmail(org.id, userId, "confirmacao", confirmacao.motivo);
  if (!politicas.enviado) await auditarFalhaEmail(org.id, userId, "politicas", politicas.motivo);
  // termsAcceptedByUserId só existe depois do create (id gerado lá); policiesEmailSentAt só se de fato saiu.
  await db.organization.update({ where: { id: org.id }, data: { termsAcceptedByUserId: userId, policiesEmailSentAt: politicas.enviado ? new Date() : null } });

  // Sessão só depois do commit (o create já retornou) — nunca antes.
  await createSession({ userId, organizationId: org.id, role: Role.OWNER, name });
  redirect("/cadastro?enviado=1");
}

export type ReenvioCodigo = "ok" | "ja" | "limite" | "falha";

/**
 * Reenvia o e-mail de confirmação para o usuário da sessão atual. Gera token novo (invalida o anterior).
 * Limite: 1 a cada 10 min, medido pelo emailVerifyExpiresAt do token vigente (sem coluna nova).
 */
export async function reenviarConfirmacao(): Promise<{ codigo: ReenvioCodigo }> {
  const s = await requireSession();
  const user = await db.user.findUnique({ where: { id: s.userId }, select: { name: true, email: true, emailVerifiedAt: true, emailVerifyExpiresAt: true } });
  if (!user) return { codigo: "falha" };
  if (user.emailVerifiedAt) return { codigo: "ja" };
  if (reenvioRecente(user.emailVerifyExpiresAt)) return { codigo: "limite" };

  const v = novoTokenVerificacao();
  await db.user.update({ where: { id: s.userId }, data: { emailVerifyTokenHash: v.hash, emailVerifyExpiresAt: v.expiraEm } });
  const r = await enviarEmail({ para: user.email, ...emailConfirmacaoConta({ nome: user.name, link: `${await baseUrl()}/verificar-email?token=${v.token}` }) });
  if (!r.enviado) {
    await auditarFalhaEmail(s.organizationId, s.userId, "confirmacao.reenvio", r.motivo);
    return { codigo: "falha" };
  }
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "auth.email.reenvio", entity: "User", entityId: s.userId });
  return { codigo: "ok" };
}

/** Versão para <form action>: reenvia e volta para a tela de sucesso do cadastro com o código. */
export async function reenviarConfirmacaoForm() {
  const { codigo } = await reenviarConfirmacao();
  redirect(`/cadastro?enviado=1&reenvio=${codigo}`);
}
