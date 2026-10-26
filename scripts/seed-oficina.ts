/**
 * Cria a conta REAL de uma oficina no banco de produção (não é o seed de demo).
 *
 * Uso (aponte para o banco de produção — no Supabase use a URL do session pooler):
 *   DATABASE_URL="postgresql://..." OFICINA_NOME="Caio Motos" OFICINA_SLUG="caio-motos" \
 *   DONO_NOME="Caio" DONO_EMAIL="caio@oficina.com.br" DONO_SENHA="uma-senha-forte" \
 *   npx tsx scripts/seed-oficina.ts
 *
 * Guardas: exige todos os campos, recusa senha fraca, nunca imprime a senha, e é idempotente por
 * e-mail (rodar de novo não duplica o dono). Diferente de prisma/seed.ts, ESTE roda em produção —
 * é justamente para isso que existe.
 */
import { PrismaClient, Role } from "@prisma/client";
import { hash } from "bcryptjs";
import { slugify, slugRejectionReason } from "../packages/domain/src";

const need = (k: string) => {
  const v = process.env[k]?.trim();
  if (!v) throw new Error(`Falta a variável ${k}.`);
  return v;
};

async function main() {
  const oficinaNome = need("OFICINA_NOME");
  const donoNome = need("DONO_NOME");
  const donoEmail = need("DONO_EMAIL").toLowerCase();
  const donoSenha = need("DONO_SENHA");
  const slug = (process.env.OFICINA_SLUG?.trim() || slugify(oficinaNome)).toLowerCase();

  if (donoSenha.length < 8) throw new Error("DONO_SENHA precisa de pelo menos 8 caracteres.");
  const slugErr = slugRejectionReason(slug);
  if (slugErr) throw new Error(`Slug inválido: ${slugErr}`);

  const prisma = new PrismaClient();
  try {
    const taken = await prisma.organization.findUnique({ where: { slug } });
    const org = taken ?? (await prisma.organization.create({ data: { name: oficinaNome, slug } }));
    if (taken) console.log(`Oficina já existia com slug "${slug}" — reaproveitando.`);

    const passwordHash = await hash(donoSenha, 12);
    const user = await prisma.user.upsert({
      where: { email: donoEmail },
      update: { name: donoNome, passwordHash },
      create: { name: donoNome, email: donoEmail, passwordHash },
    });
    await prisma.organizationUser.upsert({
      where: { organizationId_userId: { organizationId: org.id, userId: user.id } },
      update: { role: Role.OWNER },
      create: { organizationId: org.id, userId: user.id, role: Role.OWNER },
    });

    console.log("Conta criada/atualizada:");
    console.log(`  Oficina: ${org.name}  (slug: ${org.slug}, id: ${org.id})`);
    console.log(`  Dono:    ${user.name} <${user.email}>  papel OWNER`);
    console.log("  Senha:   (não exibida) — a que você passou em DONO_SENHA");
    console.log(`  Portal:  /${org.slug}  (ligue em Configurações > Perfil público quando quiser)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
