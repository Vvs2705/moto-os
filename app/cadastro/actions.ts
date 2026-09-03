"use server";
import { hash } from "bcryptjs";
import { redirect } from "next/navigation";
import { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { createSession } from "@/lib/session";
import { passwordRejectionReason } from "@/packages/domain/src";
import { uniqueOrgSlug } from "./slug";

const text = (v: FormDataEntryValue | null) => String(v ?? "").trim();
const back = (msg: string) => redirect(`/cadastro?error=${encodeURIComponent(msg)}`);
// Mensagem única para e-mail duplicado: não confirma nem nega que o e-mail já existe (anti-enumeração).
const DUPLICATE = "Não foi possível criar a conta com esses dados. Se já tem conta, entre.";
const emailSchema = z.string().email().max(254);

export async function signupAction(formData: FormData) {
  // Honeypot: o campo "website" é invisível para humanos; bot preenche. Finge sucesso e não grava nada.
  if (text(formData.get("website"))) redirect("/login");

  const orgName = text(formData.get("orgName"));
  const name = text(formData.get("name"));
  const email = text(formData.get("email")).toLowerCase();
  // trim igual ao loginAction: senha com espaço na ponta tem de entrar depois do mesmo jeito.
  const password = text(formData.get("password"));
  const confirm = text(formData.get("confirm"));

  if (orgName.length < 2 || orgName.length > 80) return back("Informe o nome da oficina (2 a 80 caracteres).");
  if (name.length < 2 || name.length > 80) return back("Informe seu nome (2 a 80 caracteres).");
  if (!emailSchema.safeParse(email).success) return back("Informe um e-mail válido.");
  const reason = passwordRejectionReason(password);
  if (reason) return back(reason);
  if (password !== confirm) return back("As senhas não coincidem.");
  if (formData.get("terms") !== "on") return back("É preciso aceitar os termos de uso para continuar.");

  const slug = await uniqueOrgSlug(orgName, async (s) => !!(await db.organization.findUnique({ where: { slug: s }, select: { id: true } })));
  const passwordHash = await hash(password, 12);

  // Nested create = UMA transação: grava Organization + User + OrganizationUser(OWNER) ou nada.
  const org = await db.organization
    .create({
      data: { name: orgName, slug, memberships: { create: { role: Role.OWNER, user: { create: { name, email, passwordHash } } } } },
      select: { id: true, memberships: { select: { userId: true } } },
    })
    .catch((e: unknown) => {
      // ponytail: P2002 = e-mail já existe (ou slug, em corrida rara); mesma mensagem genérica para ambos.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null;
      throw e;
    });
  if (!org) return back(DUPLICATE);

  const userId = org.memberships[0].userId;
  await audit({ organizationId: org.id, userId, action: "organization.signup", entity: "Organization", entityId: org.id, after: { slug } });
  // Sessão só depois do commit (o create já retornou) — nunca antes.
  await createSession({ userId, organizationId: org.id, role: Role.OWNER, name });
  redirect("/");
}
