// Cron diário (vercel.json). Protegido por CRON_SECRET: a Vercel manda "Authorization: Bearer <CRON_SECRET>".
// (a) Organizações canceladas com purgeAfter vencido → ANONIMIZA dados pessoais (LGPD). OS, estoque e
//     financeiro ficam: é o histórico contábil da oficina. (b) Apaga SyncEvent velho (o pull só serve delta).
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { SUBSCRIPTION_RULES } from "@/packages/domain/src/plans";

export const dynamic = "force-dynamic";
const DAY = 86_400_000;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "Não autorizado." }, { status: 401 });

  const now = new Date();
  const orgs = await db.organization.findMany({ where: { subscriptionStatus: "CANCELED", purgeAfter: { lt: now } }, select: { id: true } });

  let clientes = 0, usuarios = 0;
  for (const { id } of orgs) {
    const r = await db.$transaction(async (tx) => {
      const c = await tx.customer.updateMany({ where: { organizationId: id }, data: { name: "Cliente removido", document: null, phone: null, whatsapp: null, email: null, address: null, birthDate: null } });
      // Só usuários que pertencem apenas a esta organização (um mesmo login pode servir outra oficina ativa).
      const membros = await tx.organizationUser.findMany({ where: { organizationId: id }, select: { userId: true } });
      const sozinhos = await tx.user.findMany({ where: { id: { in: membros.map((m) => m.userId) }, memberships: { every: { organizationId: id } } }, select: { id: true } });
      for (const u of sozinhos) {
        await tx.user.update({ where: { id: u.id }, data: { name: "Usuário removido", email: `removido+${u.id}@moto-os.invalid`, passwordHash: "!", active: false, twoFactorEnabled: false, totpSecret: null, recoveryCodes: [] } });
      }
      await tx.organization.update({ where: { id }, data: { purgeAfter: null, mpPayerEmail: null } });
      return { c: c.count, u: sozinhos.length };
    });
    await audit({ organizationId: id, action: "billing.purge", entity: "Organization", entityId: id, after: { clientes: r.c, usuarios: r.u } });
    clientes += r.c; usuarios += r.u;
  }

  // Cancelamentos com período pago já encerrado viram CANCELED de fato (somente leitura).
  const viradas = await db.organization.updateMany({ where: { canceledAt: { not: null }, subscriptionStatus: { not: "CANCELED" }, currentPeriodEnd: { lt: now } }, data: { subscriptionStatus: "CANCELED" } });
  // Tabela de rate limit: linhas cuja janela já fechou não servem mais.
  const limites = await db.rateLimit.deleteMany({ where: { resetAt: { lt: now } } });
  const sync = await db.syncEvent.deleteMany({ where: { receivedAt: { lt: new Date(now.getTime() - SUBSCRIPTION_RULES.retentionDays * DAY) } } });

  return Response.json({ ok: true, organizacoesAnonimizadas: orgs.length, clientesAnonimizados: clientes, usuariosAnonimizados: usuarios, syncEventsApagados: sync.count, assinaturasEncerradas: viradas.count, limitesPodados: limites.count });
}
