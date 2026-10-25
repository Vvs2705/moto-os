// Anonimização (LGPD). Duas portas: a organização inteira depois do prazo de guarda (cron de retenção) e um
// cliente só, a pedido do titular (art. 18 IV/VI), pelo evento de sync CustomerAnonymized.
// O que fica: OS, itens, estoque, financeiro e caixa (histórico contábil e prova de serviço, art. 16 II).
// Arquivos: o push apaga DEPOIS do commit (ctx.afterCommit); o cron apaga ANTES e só anonimiza se deu certo.
import type { Prisma } from "@prisma/client";
import { extByMime, storedFileName } from "./media-storage";

type Tx = Prisma.TransactionClient;

export const CLIENTE_ANONIMIZADO = "Cliente anonimizado";
export const customerPiiFields = { document: null, phone: null, whatsapp: null, email: null, address: null, city: null, notes: null, birthDate: null, marketingConsent: false } as const;
const vehiclePiiFields = { plate: null, chassis: null, renavam: null, engineNumber: null, notes: null } as const;
// Chaves que podem carregar dado pessoal no payload guardado de um SyncEvent (topo ou `patch`).
const payloadPiiKeys = ["name", "document", "phone", "whatsapp", "email", "address", "city", "notes", "birthDate", "plate", "chassis", "renavam", "engineNumber", "signedName", "originalName"];

/** Nome do arquivo de cada mídia no armazenamento (o mesmo que a rota de upload grava). */
const mediaFiles = (rows: { id: string; mimeType: string }[]) =>
  rows.flatMap((m) => (extByMime[m.mimeType] ? [storedFileName(m.id, extByMime[m.mimeType]!)] : []));

function redactPayload(payload: unknown): Prisma.InputJsonValue {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return (payload ?? {}) as Prisma.InputJsonValue;
  const out: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
  for (const k of payloadPiiKeys) if (k in out) out[k] = k === "name" ? CLIENTE_ANONIMIZADO : null;
  if (out.patch && typeof out.patch === "object") out.patch = redactPayload(out.patch);
  return out as Prisma.InputJsonValue;
}

/**
 * Anonimiza um cliente e o que identifica ele: motos (placa, chassi, renavam, motor), nome de quem assinou o
 * checklist, fotos do cliente e das motos, e os payloads guardados no log de sync (um PC novo que reconstrói
 * pelo pull recebe o cliente já anonimizado). Idempotente. Devolve os arquivos a apagar depois do commit.
 */
export async function anonimizarCliente(tx: Tx, organizationId: string, customerId: string): Promise<{ arquivos: string[] }> {
  const customer = await tx.customer.findFirst({ where: { id: customerId, organizationId }, select: { id: true, syncVersion: true } });
  if (!customer) throw new Error("Cliente não encontrado.");
  await tx.customer.update({ where: { id: customer.id }, data: { name: CLIENTE_ANONIMIZADO, ...customerPiiFields, syncVersion: customer.syncVersion + 1 } });

  const vehicles = await tx.vehicle.findMany({ where: { organizationId, customerId }, select: { id: true } });
  const vehicleIds = vehicles.map((v) => v.id);
  if (vehicleIds.length > 0) await tx.vehicle.updateMany({ where: { organizationId, id: { in: vehicleIds } }, data: { ...vehiclePiiFields, syncVersion: { increment: 1 } } });

  const orders = await tx.workOrder.findMany({ where: { organizationId, customerId }, select: { id: true } });
  const orderIds = orders.map((o) => o.id);
  const checklists = orderIds.length > 0 ? await tx.checklistEntry.findMany({ where: { organizationId, workOrderId: { in: orderIds } }, select: { id: true } }) : [];
  if (checklists.length > 0) await tx.checklistEntry.updateMany({ where: { organizationId, id: { in: checklists.map((c) => c.id) } }, data: { signedName: null } });

  const media = await tx.media.findMany({ where: { organizationId, OR: [{ entityType: "Customer", entityId: customerId }, { entityType: "Vehicle", entityId: { in: vehicleIds } }] }, select: { id: true, mimeType: true } });
  if (media.length > 0) await tx.media.deleteMany({ where: { id: { in: media.map((m) => m.id) } } });

  const cadastro = [customerId, ...vehicleIds];
  const entityIds = [...cadastro, ...checklists.map((c) => c.id), ...media.map((m) => m.id)];
  const events = await tx.syncEvent.findMany({ where: { organizationId, entityId: { in: entityIds } }, select: { id: true, payload: true } });
  for (const e of events) await tx.syncEvent.update({ where: { id: e.id }, data: { payload: redactPayload(e.payload) } });
  // Auditoria do web guarda o cadastro em before/after (nome, telefone): fica o fato, sai o conteúdo.
  await tx.auditLog.updateMany({ where: { organizationId, entityId: { in: cadastro } }, data: { before: { redigido: true }, after: { redigido: true } } });

  return { arquivos: mediaFiles(media) };
}

/**
 * Anonimização da organização inteira depois do prazo de guarda (termos, item 8; privacidade, item 5).
 * Clientes, motos, textos livres da OS, checklist, mídia, auditoria, dados do pagador e o log de sync.
 */
export async function anonimizarOrganizacao(tx: Tx, organizationId: string) {
  const id = organizationId;
  const clientes = await tx.customer.updateMany({ where: { organizationId: id }, data: { name: CLIENTE_ANONIMIZADO, ...customerPiiFields } });
  await tx.vehicle.updateMany({ where: { organizationId: id }, data: vehiclePiiFields });
  await tx.workOrder.updateMany({ where: { organizationId: id }, data: { complaint: null, diagnosis: null, notes: null, mechanicNotes: null, mechanicName: null, partsAuthorization: null } });
  await tx.quote.updateMany({ where: { organizationId: id }, data: { notes: null } });
  await tx.checklistEntry.updateMany({ where: { organizationId: id }, data: { signedName: null } });
  await tx.media.deleteMany({ where: { organizationId: id } });
  await tx.auditLog.updateMany({ where: { organizationId: id }, data: { before: { redigido: true }, after: { redigido: true }, ip: null } });
  // Registro fiscal da cobrança fica nas colunas (externalId, status, valor, data); o JSON do MP tinha o pagador.
  await tx.billingEvent.updateMany({ where: { organizationId: id }, data: { raw: { redigido: true } } });
  // Log de sync inteiro: os payloads carregam tudo o que foi cadastrado, e nenhum PC dessa oficina vai mais puxar.
  const sync = await tx.syncEvent.deleteMany({ where: { organizationId: id } });
  await tx.device.updateMany({ where: { organizationId: id }, data: { name: "Computador removido" } });

  // Só usuários que pertencem apenas a esta organização (um mesmo login pode servir outra oficina ativa).
  const membros = await tx.organizationUser.findMany({ where: { organizationId: id }, select: { userId: true } });
  const sozinhos = await tx.user.findMany({ where: { id: { in: membros.map((m) => m.userId) }, memberships: { every: { organizationId: id } } }, select: { id: true } });
  for (const u of sozinhos) {
    await tx.user.update({ where: { id: u.id }, data: { name: "Usuário removido", email: `removido+${u.id}@moto-os.invalid`, passwordHash: "!", active: false, twoFactorEnabled: false, totpSecret: null, recoveryCodes: [], emailVerifyTokenHash: null } });
  }
  await tx.organization.update({
    where: { id },
    data: {
      name: "Oficina removida", legalName: null, taxId: null, phone: null, whatsapp: null, address: null,
      slug: null, publicEnabled: false, logoPath: null, about: null, instagram: null, facebook: null, mapsUrl: null,
      mpPayerEmail: null, purgeAfter: null, subscriptionStatus: "CANCELED",
    },
  });
  return { clientes: clientes.count, usuarios: sozinhos.length, syncEvents: sync.count };
}
