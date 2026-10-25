// Cupom de volta (regra em packages/domain/src/cupom.ts). O CPF/CNPJ NUNCA é gravado: só o HMAC-SHA256 dele
// com COUPON_HMAC_KEY, que fica no cofre de segredos e fora do banco. Hash puro não serve: CPF tem só 10^9
// combinações e um SHA-256 sem chave é revertido em minutos. Sem a chave configurada o cupom fica desligado.
import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { userError } from "@/packages/domain/src";
import { CUPOM_VOLTA, normalizarDocumento, tipoDocumento } from "@/packages/domain/src/cupom";
import { PLANS, type PlanCode } from "@/packages/domain/src/plans";
import { db } from "./db";
import { atualizarValorPreapproval, mpConfigurado } from "./mercadopago";
import { hitRateLimit } from "./rate-limit-db";
import { loadSessionSecret } from "./session-secret";

const DAY = 86_400_000;
/** Reserva de outra oficina com o mesmo documento bloqueia por este tempo (checkout aberto em paralelo). */
const RESERVA_MS = DAY;
/** Mesma mensagem para "já usou" e "em uso em outra conta": não revela se um CPF já foi cliente. */
const INDISPONIVEL = "O cupom não está disponível para este CPF/CNPJ.";

const chave = () => {
  const k = process.env.COUPON_HMAC_KEY;
  return k && k.length >= 32 ? k : null;
};
export const cupomDisponivel = () => chave() !== null;

export function hashDocumento(documento: string, key = chave()): string {
  if (!key) throw new Error("COUPON_HMAC_KEY ausente.");
  return createHmac("sha256", key).update(`moto-os:cupom:v1:${normalizarDocumento(documento)}`).digest("hex");
}

/** Oficina pode usar o cupom: teste acabou há pelo menos 3 dias e nunca houve pagamento aprovado. */
export async function oficinaElegivelAoCupom(organizationId: string, agora = new Date()): Promise<boolean> {
  if (!cupomDisponivel()) return false;
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { subscriptionStatus: true, trialEndsAt: true, _count: { select: { billingEvents: { where: { type: "payment", status: "approved" } } } } },
  });
  if (!org || org.subscriptionStatus !== "TRIALING" || !org.trialEndsAt || org._count.billingEvents > 0) return false;
  return agora.getTime() >= org.trialEndsAt.getTime() + CUPOM_VOLTA.apartirDoDiaDepoisDoTeste * DAY;
}

/**
 * Reserva o cupom para a oficina com o documento informado, antes de abrir o checkout. Uma reserva por
 * oficina (trocar de documento substitui a anterior). Documento que já usou o cupom é recusado.
 */
export async function reservarCupom(organizationId: string, documento: string, agora = new Date()): Promise<void> {
  if (!tipoDocumento(documento)) throw userError("Informe um CPF ou CNPJ válido para usar o cupom.");
  if (!(await hitRateLimit(`cupom:${organizationId}`, 5, 3600))) throw userError("Muitas tentativas com o cupom. Tente de novo em uma hora.");
  const documentHash = hashDocumento(documento);
  try {
    await db.$transaction(async (tx) => {
      const atual = await tx.couponRedemption.findUnique({ where: { documentHash } });
      if (atual?.confirmedAt) throw userError(INDISPONIVEL);
      if (atual && atual.organizationId !== organizationId && agora.getTime() - atual.reservedAt.getTime() < RESERVA_MS) throw userError(INDISPONIVEL);
      await tx.couponRedemption.deleteMany({ where: { organizationId, confirmedAt: null, documentHash: { not: documentHash } } });
      if (atual) await tx.couponRedemption.update({ where: { documentHash }, data: { organizationId, reservedAt: agora, code: CUPOM_VOLTA.codigo, preapprovalId: null } });
      else await tx.couponRedemption.create({ data: { documentHash, organizationId, code: CUPOM_VOLTA.codigo, reservedAt: agora } });
    });
  } catch (err) {
    // Duas contas criando a mesma reserva ao mesmo tempo: a segunda perde.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw userError(INDISPONIVEL);
    throw err;
  }
}

/** Liga a reserva da oficina à assinatura com desconto recém-criada no MP (só pagamento dela vale o cupom). */
export const vincularAssinaturaAoCupom = (organizationId: string, preapprovalId: string | null) =>
  db.couponRedemption.updateMany({ where: { organizationId, confirmedAt: null }, data: { preapprovalId } });

/**
 * O titular do cartão também gasta o cupom: o documento que o MP informa no pagamento vira uma reserva já
 * usada. Quem trocou o CPF digitado por um gerado não consegue repetir com o mesmo cartão/titular.
 */
export async function registrarPagadorDoCupom(organizationId: string, documentoPagador: string | null | undefined, usadoEm: Date) {
  if (!documentoPagador || !chave() || !tipoDocumento(documentoPagador)) return;
  const documentHash = hashDocumento(documentoPagador);
  await db.couponRedemption.upsert({
    where: { documentHash },
    create: { documentHash, organizationId, code: CUPOM_VOLTA.codigo, reservedAt: usadoEm, confirmedAt: usadoEm, fullPriceAt: usadoEm },
    update: {},
  });
  // Já havia reserva não paga desse documento (em outra conta): passa a contar como usada.
  await db.couponRedemption.updateMany({ where: { documentHash, confirmedAt: null }, data: { confirmedAt: usadoEm } });
}

/**
 * Cron diário: cupom já pago cuja assinatura não voltou ao preço cheio (o MP recusou no webhook). Tenta de
 * novo todo dia; enquanto isso, a próxima cobrança com desconto ainda libera o acesso (o webhook aceita).
 */
export async function restaurarPrecoCheio(): Promise<{ restaurados: number; falhas: number }> {
  const r = { restaurados: 0, falhas: 0 };
  if (!mpConfigurado()) return r;
  const pendentes = await db.couponRedemption.findMany({ where: { confirmedAt: { not: null }, fullPriceAt: null, preapprovalId: { not: null } }, take: 50 });
  for (const c of pendentes) {
    const org = await db.organization.findUnique({ where: { id: c.organizationId }, select: { plan: true } });
    const plano = org && PLANS[org.plan as PlanCode];
    if (!plano || plano.contactSales) continue;
    try {
      await atualizarValorPreapproval(c.preapprovalId!, plano.monthlyCents);
      await db.couponRedemption.update({ where: { documentHash: c.documentHash }, data: { fullPriceAt: new Date() } });
      r.restaurados += 1;
    } catch (err) {
      r.falhas += 1;
      console.error("cupom: falha ao voltar ao preço cheio; tenta amanhã", c.organizationId, err instanceof Error ? err.message : err);
    }
  }
  return r;
}

// ---------------------------------------------------------------- descadastro dos e-mails de oferta

const assinaturaDescadastro = (organizationId: string) =>
  createHmac("sha256", loadSessionSecret()).update(`moto-os:descadastro:v1:${organizationId}`).digest("base64url");

export const linkDescadastro = (base: string, organizationId: string) =>
  `${base}/descadastrar?o=${encodeURIComponent(organizationId)}&t=${assinaturaDescadastro(organizationId)}`;

export function descadastroValido(organizationId: string, token: string): boolean {
  const a = Buffer.from(assinaturaDescadastro(organizationId));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
