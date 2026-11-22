import { Prisma } from "@prisma/client";
import { z } from "zod";
import { canTransitionWorkOrder, hasPermission, partNatures, reopenableWorkOrderStatuses, workOrderStatuses, type PermissionValue, type RoleValue } from "@/packages/domain/src";
import { mediaMimeTypes, partSaleItemId, quoteItemId, workOrderItemId } from "@/packages/sync/src";
import { anonimizarCliente, CLIENTE_ANONIMIZADO } from "@/lib/lgpd";
import { deleteMedia } from "@/lib/media-storage";
import { consumingWorkOrderStatuses, lockProducts } from "@/lib/stock-guard";

export type Tx = Prisma.TransactionClient;

export type IncomingSyncEvent = {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  operation: string;
  payload: unknown;
  createdAt: string;
};

export type ApplyContext = {
  organizationId: string; deviceId: string; userId: string;
  // Efeitos fora do banco (apagar arquivo no Blob): quem chama roda DEPOIS do commit, nunca dentro da transação.
  afterCommit?: Array<() => Promise<void>>;
};

const cents = (value: number) => (value / 100).toFixed(2);
const thousandths = (value: number) => (value / 1000).toFixed(3);
const int = z.number().int();
const uuid = z.string().uuid();
const optionalText = z.string().nullish();
const status = z.enum(workOrderStatuses);
// Natureza da peça (CDC art. 21/70) — opcional: dispositivo antigo não envia, linha antiga fica NULL.
const partNature = z.enum(partNatures).nullish();
// mesma conta do desktop (packages/database-local lineTotalCents): milésimos × centavos, arredondado em centavos
const lineCents = (i: { quantityThousandths: number; unitPriceCents: number }) => Math.round((i.quantityThousandths * i.unitPriceCents) / 1000);
// Valores vêm do cliente (achado MÉDIO de 2026-09-03): nada negativo, e desconto nunca maior que a linha.
const quoteItem = z.object({ type: z.enum(["SERVICE", "PART", "SUPPLY"]), description: z.string().min(1), productId: optionalText, quantityThousandths: int.positive(), unitPriceCents: int.nonnegative(), discountCents: int.nonnegative().default(0), nature: partNature })
  .refine((i) => i.discountCents <= lineCents(i), { message: "Desconto maior que o valor do item.", path: ["discountCents"] });
// Versão otimista: o dispositivo manda a base; a versão resultante é do servidor (base + 1), não do payload.
const versioned = { baseVersion: int.positive() };

// Each handler applies ONE local event to Postgres inside the push transaction. Throwing => event REJECTED (recorded, never retried
// blindly by the server; the client keeps it in ERROR with the message). organization_id always comes from the authenticated token.
//
// AUTORIA (achado MÉDIO de 2026-08-24): userId NUNCA vem do payload — vem de ctx.userId, que sai do token
// autenticado. Antes, um mecânico podia atribuir a baixa de estoque ou o recebimento em dinheiro ao dono.
// Os schemas abaixo NÃO são .strict(): o zod descarta silenciosamente a chave `userId` que os dispositivos
// antigos continuam enviando, então remover o campo do schema não rejeita nenhum evento em trânsito.
const handlers: Record<string, (tx: Tx, event: IncomingSyncEvent, ctx: ApplyContext) => Promise<void>> = {
  async CustomerCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, name: z.string().min(1), document: optionalText, phone: optionalText, whatsapp: optionalText, email: optionalText, address: optionalText, city: optionalText, notes: optionalText, marketingConsent: z.boolean().default(false) }).parse(event.payload);
    await tx.customer.create({ data: { id: p.id, organizationId: ctx.organizationId, name: p.name, document: p.document, phone: p.phone, whatsapp: p.whatsapp, email: p.email, address: p.address, city: p.city, notes: p.notes, marketingConsent: p.marketingConsent, createdAt: new Date(event.createdAt) } });
  },

  async CustomerUpdated(tx, event, ctx) {
    const p = z.object({
      ...versioned,
      patch: z.object({ name: z.string().min(1).optional(), document: optionalText, phone: optionalText, whatsapp: optionalText, email: optionalText, address: optionalText, city: optionalText, notes: optionalText, marketingConsent: z.boolean().optional() }).strict(),
    }).parse(event.payload);
    const row = await assertOwned(tx.customer.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Cliente não encontrado.");
    // LGPD: depois de anonimizado, nenhum PC nem a web devolve dado pessoal a esse cliente
    if (row.name === CLIENTE_ANONIMIZADO) throw new Error("Os dados deste cliente foram excluídos e não podem ser editados.");
    if (row.syncVersion !== p.baseVersion) throw new Error(`Conflito: cliente está na versão ${row.syncVersion}, evento partiu da ${p.baseVersion}.`);
    await tx.customer.update({ where: { id: row.id }, data: { ...p.patch, syncVersion: row.syncVersion + 1 } });
  },

  // Pedido de eliminação do titular (LGPD art. 18 IV/VI). Não é otimista: anonimizar vence qualquer versão,
  // e repetir não muda nada. Os arquivos saem depois do commit (ctx.afterCommit), ver lib/lgpd.ts.
  async CustomerAnonymized(tx, event, ctx) {
    z.object({ id: z.string().min(1) }).parse(event.payload);
    const { arquivos } = await anonimizarCliente(tx, ctx.organizationId, event.entityId);
    ctx.afterCommit?.push(() => deleteMedia(ctx.organizationId, arquivos));
  },

  async VehicleUpdated(tx, event, ctx) {
    const p = z.object({
      ...versioned,
      patch: z.object({ brand: z.string().min(1).optional(), model: z.string().min(1).optional(), plate: optionalText, chassis: optionalText, modelYear: int.nullish(), color: optionalText, currentKm: int.nonnegative().optional(), notes: optionalText }).strict(),
    }).parse(event.payload);
    const row = await assertOwned(tx.vehicle.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId }, include: { customer: { select: { name: true } } } }), "Moto não encontrada.");
    // LGPD: placa, chassi e observações identificam o dono; moto de cliente anonimizado não os recebe de volta
    if (row.customer?.name === CLIENTE_ANONIMIZADO && (p.patch.plate || p.patch.chassis || p.patch.notes)) throw new Error("Os dados do dono desta moto foram excluídos; placa, chassi e observações não podem voltar.");
    if (row.syncVersion !== p.baseVersion) throw new Error(`Conflito: moto está na versão ${row.syncVersion}, evento partiu da ${p.baseVersion}.`);
    await tx.vehicle.update({ where: { id: row.id }, data: { ...p.patch, syncVersion: row.syncVersion + 1 } });
  },

  async ProductUpdated(tx, event, ctx) {
    const p = z.object({
      ...versioned,
      patch: z.object({ name: z.string().min(1).optional(), barcode: optionalText, oemCode: optionalText, category: optionalText, brand: optionalText, unit: z.string().min(1).optional(), location: optionalText, costCents: int.nonnegative().optional(), priceCents: int.nonnegative().optional(), minStockThousandths: int.nonnegative().optional(), active: z.boolean().optional(), defaultNature: z.enum(partNatures).optional() }).strict(),
    }).parse(event.payload);
    const row = await assertOwned(tx.product.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Produto não encontrado.");
    if (row.syncVersion !== p.baseVersion) throw new Error(`Conflito: produto está na versão ${row.syncVersion}, evento partiu da ${p.baseVersion}.`);
    const { costCents, priceCents, minStockThousandths, ...rest } = p.patch;
    await tx.product.update({
      where: { id: row.id },
      data: {
        ...rest,
        ...(costCents !== undefined ? { cost: cents(costCents) } : {}),
        ...(priceCents !== undefined ? { price: cents(priceCents) } : {}),
        ...(minStockThousandths !== undefined ? { minStock: thousandths(minStockThousandths) } : {}),
        syncVersion: row.syncVersion + 1,
      },
    });
  },

  async VehicleCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, customerId: z.string(), brand: z.string().min(1), model: z.string().min(1), plate: optionalText, chassis: optionalText, modelYear: int.nullish(), color: optionalText, displacementCc: int.positive().nullish(), currentKm: int.default(0), notes: optionalText }).parse(event.payload);
    const owner = await assertOwned(tx.customer.findFirst({ where: { id: p.customerId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    if (owner.name === CLIENTE_ANONIMIZADO) throw new Error("Os dados deste cliente foram excluídos; não dá para cadastrar moto para ele.");
    await tx.vehicle.create({ data: { id: p.id, organizationId: ctx.organizationId, customerId: p.customerId, brand: p.brand, model: p.model, plate: p.plate, chassis: p.chassis, modelYear: p.modelYear, color: p.color, displacementCc: p.displacementCc, currentKm: p.currentKm, notes: p.notes, createdAt: new Date(event.createdAt) } });
  },

  async ProductCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, sku: z.string().min(1), name: z.string().min(1), costCents: int.nonnegative(), priceCents: int.nonnegative(), barcode: optionalText, oemCode: optionalText, category: optionalText, brand: optionalText, unit: z.string().default("UN"), location: optionalText, minStockThousandths: int.default(0), defaultNature: partNature }).parse(event.payload);
    await tx.product.create({ data: { id: p.id, organizationId: ctx.organizationId, sku: p.sku, name: p.name, cost: cents(p.costCents), price: cents(p.priceCents), barcode: p.barcode, oemCode: p.oemCode, category: p.category, brand: p.brand, unit: p.unit, location: p.location, minStock: thousandths(p.minStockThousandths), defaultNature: p.defaultNature ?? undefined, createdAt: new Date(event.createdAt) } });
  },

  async WorkOrderCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, customerId: z.string(), vehicleId: z.string(), entryKm: int.nonnegative(), complaint: optionalText, quoteId: optionalText, expectedAt: optionalText, number: z.string().min(1), status, historyId: uuid, partsAuthorization: optionalText }).parse(event.payload);
    await assertOwned(tx.vehicle.findFirst({ where: { id: p.vehicleId, customerId: p.customerId, organizationId: ctx.organizationId } }), "Cliente/moto inválido.");
    // quoteId é único na OS: apontar para orçamento de outra oficina travaria a aprovação legítima dela
    if (p.quoteId) await assertOwned(tx.quote.findFirst({ where: { id: p.quoteId, organizationId: ctx.organizationId } }), "Orçamento inválido.");
    await tx.workOrder.create({
      data: {
        id: p.id, organizationId: ctx.organizationId, customerId: p.customerId, vehicleId: p.vehicleId, quoteId: p.quoteId ?? undefined, number: p.number, status: p.status, entryKm: p.entryKm, complaint: p.complaint, partsAuthorization: p.partsAuthorization ?? undefined,
        expectedAt: p.expectedAt ? new Date(p.expectedAt) : undefined, entryAt: new Date(event.createdAt), createdAt: new Date(event.createdAt),
        statusHistory: { create: { id: p.historyId, toStatus: p.status, userId: ctx.userId, createdAt: new Date(event.createdAt) } },
      },
    });
  },

  async WorkOrderStatusChanged(tx, event, ctx) {
    const p = z.object({ from: status, to: status, note: optionalText, historyId: uuid }).parse(event.payload);
    const wo = await assertOwned(tx.workOrder.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "OS não encontrada.");
    if (wo.status !== p.from) throw new Error(`Conflito: OS está em ${wo.status}, evento esperava ${p.from}.`);
    if (!canTransitionWorkOrder(p.from, p.to)) throw new Error(`Transição inválida: ${p.from} -> ${p.to}`);
    const when = new Date(event.createdAt);
    await compareAndSet(tx.workOrder.updateMany({ where: { id: wo.id, organizationId: ctx.organizationId, status: p.from }, data: { status: p.to, completedAt: p.to === "COMPLETED" ? when : wo.completedAt, deliveredAt: p.to === "DELIVERED" ? when : wo.deliveredAt } }), `Conflito: a OS saiu de ${p.from} enquanto o evento era aplicado.`);
    await tx.workOrderStatusHistory.create({ data: { id: p.historyId, workOrderId: wo.id, fromStatus: p.from, toStatus: p.to, userId: ctx.userId, note: p.note, createdAt: when } });
    // OS cancelada não cobra nem segura peça (achado do teste de uso de 2026-11-22: o recebível seguia em
    // aberto no Painel e as peças reservadas). Conta já paga fica como está: devolução é estorno, à parte.
    // O PC aplica o mesmo efeito ao receber este evento (packages/database-local/src/apply-remote.ts).
    if (p.to === "CANCELED") {
      if (wo.quoteId) await tx.stockReservation.updateMany({ where: { organizationId: ctx.organizationId, quoteId: wo.quoteId, active: true }, data: { active: false, releasedAt: when } });
      await tx.financialAccount.updateMany({ where: { organizationId: ctx.organizationId, originType: "WORK_ORDER", originId: wo.id, status: "OPEN" }, data: { status: "CANCELED" } });
    }
  },

  async WorkOrderReopened(tx, event, ctx) {
    const p = z.object({ from: status, to: z.literal("IN_PROGRESS"), reason: z.string().min(5), historyId: uuid }).parse(event.payload);
    const wo = await assertOwned(tx.workOrder.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "OS não encontrada.");
    if (wo.status !== p.from) throw new Error(`Conflito: OS está em ${wo.status}, reabertura partia de ${p.from}.`);
    if (!reopenableWorkOrderStatuses.includes(p.from)) throw new Error(`OS em ${p.from} não pode ser reaberta.`);
    const when = new Date(event.createdAt);
    await compareAndSet(tx.workOrder.updateMany({ where: { id: wo.id, organizationId: ctx.organizationId, status: p.from }, data: { status: "IN_PROGRESS", completedAt: null, deliveredAt: null } }), `Conflito: a OS saiu de ${p.from} enquanto a reabertura era aplicada.`);
    await tx.workOrderStatusHistory.create({ data: { id: p.historyId, workOrderId: wo.id, fromStatus: p.from, toStatus: "IN_PROGRESS", userId: ctx.userId, note: `Reabertura: ${p.reason}`, createdAt: when } });
  },

  async ChecklistCompleted(tx, event, ctx) {
    const p = z.object({ id: uuid, workOrderId: z.string(), payload: z.record(z.string(), z.unknown()), templateName: z.string().default("Entrada padrão"), signedName: optionalText }).parse(event.payload);
    await assertOwned(tx.workOrder.findFirst({ where: { id: p.workOrderId, organizationId: ctx.organizationId } }), "OS inválida.");
    await tx.checklistEntry.create({ data: { id: p.id, organizationId: ctx.organizationId, workOrderId: p.workOrderId, userId: ctx.userId, templateName: p.templateName, payload: p.payload as Prisma.InputJsonValue, signedName: p.signedName, createdAt: new Date(event.createdAt) } });
  },

  async QuoteCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, customerId: z.string(), vehicleId: z.string(), number: z.string().min(1), totalCents: int.nonnegative(), validUntil: z.string(), notes: optionalText, items: z.array(quoteItem).min(1).max(200) }).parse(event.payload);
    await assertOwned(tx.vehicle.findFirst({ where: { id: p.vehicleId, customerId: p.customerId, organizationId: ctx.organizationId } }), "Cliente/moto inválido.");
    const items: Prisma.QuoteItemCreateWithoutQuoteInput[] = [];
    for (const [index, i] of p.items.entries()) {
      let unitCost = "0.00";
      if (i.productId) {
        const product = await assertOwned(tx.product.findFirst({ where: { id: i.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
        unitCost = product.cost.toString();
      }
      // id derivado (packages/sync/src/ids.ts): o mesmo que o PC de origem e os outros PCs gravaram
      items.push({ id: quoteItemId(p.id, 1, index), version: 1, type: i.type, description: i.description, quantity: thousandths(i.quantityThousandths), unitPrice: cents(i.unitPriceCents), unitCost, discount: cents(i.discountCents), nature: i.nature ?? undefined, product: i.productId ? { connect: { id: i.productId } } : undefined });
    }
    await tx.quote.create({ data: { id: p.id, organizationId: ctx.organizationId, customerId: p.customerId, vehicleId: p.vehicleId, number: p.number, total: cents(p.totalCents), validUntil: new Date(p.validUntil), notes: p.notes, createdAt: new Date(event.createdAt), items: { create: items } } });
  },

  async QuoteVersionCreated(tx, event, ctx) {
    const p = z.object({ quoteVersion: int.min(2), items: z.array(quoteItem).min(1).max(200), totalCents: int.nonnegative(), ...versioned }).parse(event.payload);
    const quote = await assertOwned(tx.quote.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Orçamento não encontrado.");
    if (quote.status !== "DRAFT" && quote.status !== "SENT") throw new Error(`Conflito: orçamento já está ${quote.status}.`);
    if (p.quoteVersion !== quote.currentVersion + 1) throw new Error(`Conflito: versão de orçamento ${p.quoteVersion} não sucede a atual ${quote.currentVersion}.`);
    // avança a versão ANTES dos itens: duas versões "N+1" concorrentes não gravam itens em dobro na mesma versão
    await compareAndSet(tx.quote.updateMany({ where: { id: quote.id, organizationId: ctx.organizationId, currentVersion: quote.currentVersion, status: { in: ["DRAFT", "SENT"] } }, data: { currentVersion: p.quoteVersion, total: cents(p.totalCents) } }), `Conflito: o orçamento mudou de versão enquanto a versão ${p.quoteVersion} era aplicada.`);
    for (const [index, i] of p.items.entries()) {
      let unitCost = "0.00";
      if (i.productId) {
        const product = await assertOwned(tx.product.findFirst({ where: { id: i.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
        unitCost = product.cost.toString();
      }
      await tx.quoteItem.create({ data: { id: quoteItemId(quote.id, p.quoteVersion, index), quoteId: quote.id, version: p.quoteVersion, type: i.type, description: i.description, productId: i.productId ?? undefined, quantity: thousandths(i.quantityThousandths), unitPrice: cents(i.unitPriceCents), unitCost, discount: cents(i.discountCents), nature: i.nature ?? undefined } });
    }
  },

  async QuoteApproved(tx, event, ctx) {
    const p = z.object({
      approvedVersion: int.positive(), channel: z.string().min(1), approvedAt: z.string(), partsAuthorization: optionalText,
      workOrder: z.object({ id: uuid, number: z.string().min(1), historyId: uuid, entryKm: int.nonnegative() }),
      reservations: z.array(z.object({ id: uuid, productId: z.string(), quantityThousandths: int.positive() })),
      // amountCents do payload é ignorado: o recebível vale o total do orçamento que está no banco
      receivable: z.object({ id: uuid }),
    }).parse(event.payload);
    const quote = await assertOwned(tx.quote.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId }, include: { items: true } }), "Orçamento não encontrado.");
    if (quote.status !== "DRAFT" && quote.status !== "SENT") throw new Error(`Conflito: orçamento já está ${quote.status}.`);
    const when = new Date(p.approvedAt);
    await tx.quote.update({ where: { id: quote.id }, data: { status: "APPROVED", approvedVersion: p.approvedVersion, approvedAt: when, approvalChannel: p.channel } });
    await tx.workOrder.create({
      data: {
        id: p.workOrder.id, organizationId: ctx.organizationId, customerId: quote.customerId, vehicleId: quote.vehicleId, quoteId: quote.id, number: p.workOrder.number, status: "APPROVED", entryKm: p.workOrder.entryKm, total: quote.total, partsAuthorization: p.partsAuthorization ?? undefined, entryAt: when, createdAt: when,
        items: { create: quote.items.filter((i) => i.version === p.approvedVersion).map((i) => ({ id: workOrderItemId(p.workOrder.id, i.id), type: i.type, description: i.description, productId: i.productId, quantity: i.quantity, unitPrice: i.unitPrice, unitCost: i.unitCost, nature: i.nature })) },
        statusHistory: { create: { id: p.workOrder.historyId, toStatus: "APPROVED", userId: ctx.userId, note: "OS criada a partir de orçamento aprovado", createdAt: when } },
      },
    });
    for (const r of p.reservations) {
      await assertOwned(tx.product.findFirst({ where: { id: r.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
      await tx.stockReservation.create({ data: { id: r.id, organizationId: ctx.organizationId, productId: r.productId, quoteId: quote.id, quantity: thousandths(r.quantityThousandths), createdAt: when } });
    }
    await tx.financialAccount.create({ data: { id: p.receivable.id, organizationId: ctx.organizationId, customerId: quote.customerId, type: "RECEIVABLE", description: `OS ${p.workOrder.number}`, amount: quote.total, dueDate: when, originType: "WORK_ORDER", originId: p.workOrder.id, createdAt: when } });
  },

  async PartSaleCreated(tx, event, ctx) {
    const item = z.object({ productId: z.string(), quantityThousandths: int.positive(), unitPriceCents: int.nonnegative(), unitCostCents: int.nonnegative(), movementId: uuid, description: z.string().optional(), nature: partNature });
    const p = z.object({
      id: uuid, number: z.string().min(1), customerId: optionalText, totalCents: int.nonnegative(), paymentMethod: z.string().min(1), note: optionalText, partsAuthorization: optionalText,
      items: z.array(item).min(1).max(200), // teto: um evento que estoura o timeout em toda tentativa travaria a fila do PC em 503
      receivable: z.object({ id: uuid, amountCents: int.nonnegative(), paid: z.boolean() }),
      paymentId: z.string().uuid().nullable(), cashMovementId: z.string().uuid().nullable(), cashSessionId: z.string().uuid().nullable(),
    }).parse(event.payload);
    // total e recebível têm de ser a soma dos itens — o dispositivo não dita o valor da receita
    const sum = p.items.reduce((acc, i) => acc + lineCents(i), 0);
    if (p.totalCents !== sum || p.receivable.amountCents !== sum) throw new Error(`Total da venda (${cents(p.totalCents)}) não bate com a soma dos itens (${cents(sum)}).`);
    if (p.customerId) await assertOwned(tx.customer.findFirst({ where: { id: p.customerId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    const when = new Date(event.createdAt);

    // Deadlock de 2026-10-23 (achado ALTO A3): os itens eram inseridos primeiro (a FK pega FOR KEY SHARE em
    // cada Product) e o lock vinha depois, produto a produto. Duas vendas com 2+ peças em comum esperavam
    // uma pela outra e o Postgres matava uma — rejeitada para sempre. Agora TODOS os produtos da venda são
    // travados numa instrução só, em ordem fixa, ANTES de qualquer insert. O lock é FOR NO KEY UPDATE: ainda
    // serializa as saídas de estoque entre si, mas não briga com o KEY SHARE das FKs de outras transações.
    await lockProducts(tx, ctx.organizationId, p.items.map((i) => i.productId));
    for (const productId of new Set(p.items.map((i) => i.productId))) {
      await assertOwned(tx.product.findFirst({ where: { id: productId, organizationId: ctx.organizationId } }), "Produto inválido.");
    }

    // A venda de balcão passa a MORAR no servidor (antes só virava ledger): sem ela a natureza da peça
    // vendida não tinha onde ser guardada. É o registro do comprovante — CDC art. 21/70.
    await tx.partSale.create({
      data: {
        id: p.id, organizationId: ctx.organizationId, customerId: p.customerId ?? undefined, number: p.number, total: cents(p.totalCents),
        paymentMethod: p.paymentMethod, note: p.note, userId: ctx.userId, partsAuthorization: p.partsAuthorization ?? undefined, createdAt: when,
        items: { create: p.items.map((i, index) => ({ id: partSaleItemId(p.id, index), productId: i.productId, description: i.description ?? "", quantity: thousandths(i.quantityThousandths), unitPrice: cents(i.unitPriceCents), unitCost: cents(i.unitCostCents), nature: i.nature ?? undefined })) },
      },
    });

    // a venda avulsa também vira ledger: um movimento negativo por item, mais o financeiro
    // (os produtos já estão travados acima: sem o lock, dois balcões vendendo a última peça somam só o
    // commitado (READ COMMITTED) e ambos passam na guarda de saldo → estoque negativo)
    for (const i of p.items) {
      await tx.stockMovement.create({ data: { id: i.movementId, organizationId: ctx.organizationId, productId: i.productId, type: "POS_SALE", quantity: thousandths(-i.quantityThousandths), unitCost: cents(i.unitCostCents), reference: p.number, userId: ctx.userId, createdAt: when } });
      await assertNonNegativeStock(tx, ctx.organizationId, i.productId);
    }
    await tx.financialAccount.create({ data: { id: p.receivable.id, organizationId: ctx.organizationId, customerId: p.customerId ?? undefined, type: "RECEIVABLE", description: `Venda ${p.number}`, amount: cents(p.receivable.amountCents), dueDate: when, paidAt: p.receivable.paid ? when : null, status: p.receivable.paid ? "PAID" : "OPEN", originType: "PART_SALE", originId: p.id, createdAt: when } });
    if (p.paymentId) {
      await tx.payment.create({ data: { id: p.paymentId, organizationId: ctx.organizationId, financialAccountId: p.receivable.id, amount: cents(p.receivable.amountCents), method: p.paymentMethod, userId: ctx.userId, createdAt: when } });
    }
    if (p.cashMovementId && p.cashSessionId) {
      const session = await assertOwned(tx.cashSession.findFirst({ where: { id: p.cashSessionId, organizationId: ctx.organizationId } }), "Caixa inválido.");
      await tx.cashMovement.create({ data: { id: p.cashMovementId, cashSessionId: session.id, type: "SALE", description: `Venda ${p.number}`, amount: cents(p.receivable.amountCents), userId: ctx.userId, createdAt: when } });
    }
  },

  async StockMovementCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, productId: z.string(), workOrderId: optionalText, type: z.enum(["PURCHASE", "WORK_ORDER_CONSUMPTION", "POS_SALE", "RETURN", "WARRANTY", "ADJUSTMENT", "LOSS", "TRANSFER", "INVENTORY"]), quantityThousandths: int.refine((v) => v !== 0), unitCostCents: int.nonnegative(), reference: optionalText, note: optionalText })
      // Consumo na OS é o único movimento que o mecânico pode emitir (permissão "orders"): sem OS e saída
      // negativa, virava ajuste livre de estoque por quem não tem "inventory" (achado MÉDIO de 2026-09-03).
      .refine((v) => v.type !== "WORK_ORDER_CONSUMPTION" || (Boolean(v.workOrderId) && v.quantityThousandths < 0), { message: "Consumo na OS exige workOrderId e quantidade negativa.", path: ["workOrderId"] })
      .parse(event.payload);
    await assertOwned(tx.product.findFirst({ where: { id: p.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
    const wo = p.workOrderId ? await assertOwned(tx.workOrder.findFirst({ where: { id: p.workOrderId, organizationId: ctx.organizationId } }), "OS inválida.") : null;
    if (p.type === "WORK_ORDER_CONSUMPTION" && wo && !consumingWorkOrderStatuses.includes(wo.status)) throw new Error(`OS em ${wo.status} não está em execução; não aceita consumo de peça.`);
    // serializa por produto antes de somar o saldo (READ COMMITTED não vê o insert concorrente não-commitado)
    if (p.quantityThousandths < 0) await lockProducts(tx, ctx.organizationId, [p.productId]);
    await tx.stockMovement.create({ data: { id: p.id, organizationId: ctx.organizationId, productId: p.productId, workOrderId: p.workOrderId ?? undefined, type: p.type, quantity: thousandths(p.quantityThousandths), unitCost: cents(p.unitCostCents), reference: p.reference, note: p.note, userId: ctx.userId, createdAt: new Date(event.createdAt) } });
    // "não se consome o que não existe" só existia no cliente local e no web. Dois dispositivos offline
    // baixavam a MESMA última peça e ambos passavam na checagem local. A soma vale aqui, DEPOIS do insert,
    // dentro da transação do push: se o saldo ficou negativo o throw devolve rejeição com motivo ao dispositivo.
    // Só movimento de SAÍDA é barrado: uma entrada nunca pode ser recusada por um saldo já negativo,
    // senão um estoque estourado antes desta guarda ficaria impossível de corrigir.
    if (p.quantityThousandths < 0) await assertNonNegativeStock(tx, ctx.organizationId, p.productId);
    if (p.type === "WORK_ORDER_CONSUMPTION" && wo?.quoteId) {
      await tx.stockReservation.updateMany({ where: { organizationId: ctx.organizationId, quoteId: wo.quoteId, productId: p.productId, active: true }, data: { active: false, releasedAt: new Date(event.createdAt) } });
    }
  },

  async StockReserved(tx, event, ctx) {
    const p = z.object({ id: uuid, productId: z.string(), quoteId: z.string(), quantityThousandths: int.positive() }).parse(event.payload);
    await assertOwned(tx.quote.findFirst({ where: { id: p.quoteId, organizationId: ctx.organizationId } }), "Orçamento inválido.");
    await assertOwned(tx.product.findFirst({ where: { id: p.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
    await tx.stockReservation.create({ data: { id: p.id, organizationId: ctx.organizationId, productId: p.productId, quoteId: p.quoteId, quantity: thousandths(p.quantityThousandths), createdAt: new Date(event.createdAt) } });
  },

  async FinancialAccountCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, type: z.enum(["RECEIVABLE", "PAYABLE"]), description: z.string().min(1), amountCents: int.positive(), dueDate: z.string(), customerId: optionalText, originType: optionalText, originId: optionalText, category: optionalText }).parse(event.payload);
    // isolamento de tenant: o cliente referenciado tem de ser da mesma organização do token
    if (p.customerId) await assertOwned(tx.customer.findFirst({ where: { id: p.customerId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    await tx.financialAccount.create({ data: { id: p.id, organizationId: ctx.organizationId, type: p.type, description: p.description, amount: cents(p.amountCents), dueDate: new Date(p.dueDate.length === 10 ? `${p.dueDate}T12:00:00Z` : p.dueDate), customerId: p.customerId ?? undefined, originType: p.originType, originId: p.originId, category: p.category, createdAt: new Date(event.createdAt) } });
  },

  async PaymentReceived(tx, event, ctx) {
    const p = z.object({ id: uuid, accountId: z.string(), amountCents: int.positive(), method: z.string().min(1), note: optionalText, receivedAt: z.string() }).parse(event.payload);
    // serializa por conta ANTES de ler o status: dois recebimentos do mesmo título em bancadas diferentes não podem ambos ver OPEN
    await lockFinancialAccount(tx, ctx.organizationId, p.accountId);
    const account = await assertOwned(tx.financialAccount.findFirst({ where: { id: p.accountId, organizationId: ctx.organizationId } }), "Conta inválida.");
    if (account.status !== "OPEN") throw new Error(`Conflito: conta está ${account.status}.`);
    await tx.payment.create({ data: { id: p.id, organizationId: ctx.organizationId, financialAccountId: account.id, amount: cents(p.amountCents), method: p.method, userId: ctx.userId, note: p.note, createdAt: new Date(p.receivedAt) } });
    await tx.financialAccount.update({ where: { id: account.id }, data: { status: "PAID", paidAt: new Date(p.receivedAt) } });
  },

  async PaymentReversed(tx, event, ctx) {
    const p = z.object({ id: uuid, paymentId: z.string(), accountId: z.string(), amountCents: int.negative(), note: optionalText, reversedAt: z.string() }).parse(event.payload);
    const original = await assertOwned(tx.payment.findFirst({ where: { id: p.paymentId, organizationId: ctx.organizationId } }), "Pagamento não encontrado.");
    await lockFinancialAccount(tx, ctx.organizationId, original.financialAccountId);
    if (await tx.payment.findFirst({ where: { reversesPaymentId: original.id } })) throw new Error("Pagamento já estornado.");
    await tx.payment.create({ data: { id: p.id, organizationId: ctx.organizationId, financialAccountId: original.financialAccountId, amount: cents(p.amountCents), method: original.method, reversesPaymentId: original.id, userId: ctx.userId, note: p.note, createdAt: new Date(p.reversedAt) } });
    // estorno de conta de OS cancelada não volta a ser "a receber" (o PC faz o mesmo: REVERSED_ACCOUNT_STATUS_SQL)
    const account = await tx.financialAccount.findFirst({ where: { id: original.financialAccountId, organizationId: ctx.organizationId } });
    const canceledOrder = account?.originType === "WORK_ORDER" && account.originId
      ? await tx.workOrder.findFirst({ where: { id: account.originId, organizationId: ctx.organizationId, status: "CANCELED" } })
      : null;
    await tx.financialAccount.update({ where: { id: original.financialAccountId }, data: { status: canceledOrder ? "CANCELED" : "OPEN", paidAt: null } });
  },

  async WorkOrderNotesUpdated(tx, event, ctx) {
    // Observação do mecânico: dado interno da oficina. Sobe para a nuvem para não se perder
    // na troca de máquina, mas NUNCA é exposto pelo portal do cliente (ver app/api/portal).
    const notesFields = { mechanicNotes: optionalText, mechanicName: optionalText };
    const p = z.object({ ...versioned, ...notesFields, previous: z.object(notesFields).optional() }).parse(event.payload);
    const row = await assertOwned(tx.workOrder.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "OS não encontrada.");
    // O responsável pela observação é quem está autenticado (mechanicUserId do payload é descartado).
    // Nome do responsável vale sozinho (sai no comprovante), igual ao que o PC grava: zerar o nome quando
    // não há texto deixava servidor e PC diferentes e a próxima edição daquele PC conflitava para sempre.
    const data = { mechanicNotes: p.mechanicNotes ?? null, mechanicName: p.mechanicName ?? null, mechanicUserId: p.mechanicNotes || p.mechanicName ? ctx.userId : null };
    // Antes era a última gravação que valia: duas bancadas editando a mesma observação, a que sincronizava
    // depois apagava a outra sem ninguém saber. Agora o dispositivo manda o texto de onde partiu (`previous`)
    // e a gravação é compare-and-set sobre ELE: só conflita quem mexeu na MESMA observação. Uma troca de
    // status feita no balcão enquanto o mecânico escreve não derruba a observação (a versão da OS mudou,
    // o texto não). Escrever o mesmo texto que já está lá também não é conflito.
    // Dispositivo antigo (sem `previous`) continua como antes.
    const alreadyThere = (row.mechanicNotes ?? null) === data.mechanicNotes && (row.mechanicName ?? null) === data.mechanicName;
    if (!p.previous || alreadyThere) {
      await tx.workOrder.update({ where: { id: row.id }, data });
      return;
    }
    await compareAndSet(
      tx.workOrder.updateMany({ where: { id: row.id, organizationId: ctx.organizationId, mechanicNotes: p.previous.mechanicNotes ?? null, mechanicName: p.previous.mechanicName ?? null }, data }),
      "Conflito: a observação desta OS foi alterada em outro computador. Abra a OS, confira o texto atual e escreva de novo.",
    );
  },

  async CashOpened(tx, event, ctx) {
    const p = z.object({ id: uuid, openingAmountCents: int.nonnegative(), openedAt: z.string() }).parse(event.payload);
    // "um caixa aberto por organização" existia só no cliente local e no web. Dois desktops offline abriam
    // caixa na mesma manhã e ambos recebiam ACK — o valor esperado no fechamento saía errado nos dois.
    // Rejeitar é o comportamento certo: o operador vê o conflito em vez de descobrir na conferência.
    if (await tx.cashSession.findFirst({ where: { organizationId: ctx.organizationId, closedAt: null } })) {
      throw new Error("Já existe um caixa aberto.");
    }
    try {
      await tx.cashSession.create({ data: { id: p.id, organizationId: ctx.organizationId, openedById: ctx.userId, openingAmount: cents(p.openingAmountCents), openedAt: new Date(p.openedAt) } });
    } catch (error) {
      // corrida entre dois pushes: o índice único parcial CashSession_one_open_per_org (migração 20260824130000) decide
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error("Já existe um caixa aberto.");
      throw error;
    }
  },

  async CashMovementCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, cashSessionId: z.string(), type: z.enum(["SALE", "RECEIPT", "WITHDRAWAL", "SUPPLY", "EXPENSE", "CORRECTION"]), description: z.string().min(1), amountCents: int.refine((v) => v !== 0) }).parse(event.payload);
    const session = await assertOwned(tx.cashSession.findFirst({ where: { id: p.cashSessionId, organizationId: ctx.organizationId } }), "Caixa inválido.");
    if (session.closedAt && session.closedAt < new Date(event.createdAt)) throw new Error("Caixa já fechado.");
    await tx.cashMovement.create({ data: { id: p.id, cashSessionId: session.id, type: p.type, description: p.description, amount: cents(p.amountCents), userId: ctx.userId, createdAt: new Date(event.createdAt) } });
  },

  async CashClosed(tx, event, ctx) {
    const p = z.object({ closedAt: z.string(), closingCountedCents: int.nonnegative() }).parse(event.payload);
    const session = await assertOwned(tx.cashSession.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Caixa inválido.");
    if (session.closedAt) throw new Error("Caixa já fechado.");
    await compareAndSet(tx.cashSession.updateMany({ where: { id: session.id, organizationId: ctx.organizationId, closedAt: null }, data: { closedAt: new Date(p.closedAt), closedById: ctx.userId, closingCounted: cents(p.closingCountedCents) } }), "Caixa já fechado.");
  },

  async FileQueued(tx, event, ctx) {
    // mimeType fechado na allowlist (XSS armazenado de 2026-09-03: text/html rotulado como foto); o upload confere os magic bytes
    const p = z.object({ id: uuid, entityType: z.enum(["WorkOrder", "Customer", "Vehicle"]), entityId: z.string(), category: z.string(), localPath: z.string(), mimeType: z.enum(mediaMimeTypes), originalName: z.string(), sizeBytes: int.nonnegative(), visibleToCustomer: z.boolean().default(false) }).parse(event.payload);
    // a entidade anexada tem de pertencer à organização do token
    // z.enum acima elimina o "senão": não existe entityType que escape da checagem de posse.
    if (p.entityType === "WorkOrder") await assertOwned(tx.workOrder.findFirst({ where: { id: p.entityId, organizationId: ctx.organizationId } }), "OS inválida.");
    else if (p.entityType === "Customer") await assertOwned(tx.customer.findFirst({ where: { id: p.entityId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    else await assertOwned(tx.vehicle.findFirst({ where: { id: p.entityId, organizationId: ctx.organizationId } }), "Moto inválida.");
    // Binary upload happens through /api/v1/sync/files; until then the record points at the device-local copy.
    await tx.media.create({ data: { id: p.id, organizationId: ctx.organizationId, entityType: p.entityType, entityId: p.entityId, category: p.category, url: `device://${ctx.deviceId}/${p.localPath}`, mimeType: p.mimeType, originalName: p.originalName, sizeBytes: p.sizeBytes, visibleToCustomer: p.visibleToCustomer, uploadedById: ctx.userId, createdAt: new Date(event.createdAt) } });
  },
};

async function assertOwned<T>(query: Promise<T | null>, message: string): Promise<T> {
  const row = await query;
  if (!row) throw new Error(message);
  return row;
}

/**
 * Transição de estado com compare-and-set (achado MÉDIO M1 de 2026-10-23): ler o status e depois fazer
 * update({ where: { id } }) deixava dois eventos concorrentes partirem do MESMO estado e ambos levarem ACK.
 * O updateMany com o estado esperado no WHERE espera o lock da linha e reavalia a condição (READ COMMITTED):
 * quem chega depois vê 0 linhas e recebe o conflito, igual ao caso sequencial.
 */
async function compareAndSet(update: Promise<{ count: number }>, conflict: string) {
  if ((await update).count !== 1) throw new Error(conflict);
}

/** Mesmo padrão do lock por produto: SELECT ... FOR UPDATE antes de ler/gravar o título (READ COMMITTED). */
function lockFinancialAccount(tx: Tx, organizationId: string, accountId: string) {
  return tx.$executeRaw`SELECT 1 FROM "FinancialAccount" WHERE id = ${accountId} AND "organizationId" = ${organizationId} FOR UPDATE`;
}

/**
 * Saldo do produto = soma do ledger de movimentos. Chamado DEPOIS do insert, ainda na transação
 * do push: se ficou negativo, o throw desfaz tudo e o dispositivo recebe a rejeição com motivo.
 * ponytail: soma o ledger inteiro do produto a cada movimento — barato no volume de uma oficina.
 * Se um dia doer, materialize um saldo por produto e troque a agregação por leitura de coluna.
 */
async function assertNonNegativeStock(tx: Tx, organizationId: string, productId: string) {
  const { _sum } = await tx.stockMovement.aggregate({ _sum: { quantity: true }, where: { organizationId, productId } });
  if (Number(_sum.quantity ?? 0) < 0) throw new Error("Estoque insuficiente: o movimento deixaria o saldo negativo.");
}

/**
 * RBAC do push (achado MÉDIO de 2026-08-24): `authenticateDevice` devolve o papel e a rota descartava.
 * Um MECHANIC (permissão só de `orders`) quitava conta a receber, mudava preço e fechava caixa pelo sync.
 * A matriz de permissões é a de packages/domain/src/rbac.ts — a mesma do web, não uma segunda cópia.
 */
const eventPermissions: Record<string, PermissionValue> = {
  CustomerCreated: "customers", CustomerUpdated: "customers", CustomerAnonymized: "privacy",
  VehicleCreated: "vehicles", VehicleUpdated: "vehicles",
  ProductCreated: "inventory", ProductUpdated: "inventory",
  WorkOrderCreated: "orders", WorkOrderStatusChanged: "orders", WorkOrderReopened: "orders", WorkOrderNotesUpdated: "orders",
  ChecklistCompleted: "orders", FileQueued: "orders",
  QuoteCreated: "quotes", QuoteVersionCreated: "quotes", QuoteApproved: "quotes",
  StockMovementCreated: "inventory", StockReserved: "inventory",
  // Venda de balcão movimenta dinheiro e caixa (paga + registra no caixa), não é só baixa de estoque —
  // gate por "cash" para o STOCK (só inventory) não conseguir fechar venda com pagamento. OWNER/MANAGER/FINANCE alcançam.
  PartSaleCreated: "cash",
  FinancialAccountCreated: "finance", PaymentReceived: "finance", PaymentReversed: "finance",
  CashOpened: "cash", CashMovementCreated: "cash", CashClosed: "cash",
};

/** `undefined` = tipo de evento sem handler; quem chama deixa o UnknownEventTypeError falar. */
export function syncEventPermission(event: { eventType: string; payload: unknown }): PermissionValue | undefined {
  // Consumo de peça na OS é trabalho de bancada, não de estoque: é o mecânico quem dá a baixa.
  // Mesma regra do consumePart no web (app/actions.ts exige "orders", não "inventory").
  if (event.eventType === "StockMovementCreated" && (event.payload as { type?: unknown })?.type === "WORK_ORDER_CONSUMPTION") return "orders";
  return eventPermissions[event.eventType];
}

/**
 * RBAC do PULL (achado ALTO de 2026-09-03): o pull entregava CPF, e-mail, endereço e o caixa a qualquer token.
 * Leitura é mais larga que escrita de propósito: o SQLite do desktop tem FK (OS → cliente/moto/orçamento,
 * item → produto), então quem trabalha na OS precisa receber os cadastros operacionais. O corte é onde dói:
 *  - dinheiro (permissão "finance"/"cash" no mapa do push) só para quem tem a permissão;
 *  - dado pessoal do cliente (documento, e-mail, endereço) sai redigido para quem não tem "customers" —
 *    nome e telefone/WhatsApp ficam, o mecânico precisa avisar o cliente.
 * O cursor avança pelo que foi LIDO, não pelo que foi entregue: evento filtrado hoje não volta se o papel mudar.
 */
const customerPii = ["document", "email", "address"] as const;
export function filterPullChanges<T extends { eventType: string; payload: unknown }>(role: RoleValue, changes: T[]): T[] {
  const out: T[] = [];
  for (const change of changes) {
    const permission = syncEventPermission(change);
    if (permission === "finance" || permission === "cash") {
      if (hasPermission(role, permission)) out.push(change);
      continue;
    }
    if ((change.eventType === "CustomerCreated" || change.eventType === "CustomerUpdated") && !hasPermission(role, "customers") && change.payload && typeof change.payload === "object") {
      const payload = { ...(change.payload as Record<string, unknown>) };
      const target = change.eventType === "CustomerUpdated" && payload.patch && typeof payload.patch === "object" ? (payload.patch = { ...(payload.patch as Record<string, unknown>) }) : payload;
      for (const key of customerPii) delete target[key];
      out.push({ ...change, payload });
      continue;
    }
    out.push(change);
  }
  return out;
}

/**
 * Evento que ESTE servidor ainda não conhece — quase sempre um desktop mais novo que a nuvem.
 * Diferente de um conflito ou payload inválido: não é culpa do dado, é versão. Por isso a rota
 * de push não grava rejeição definitiva; o dispositivo continua tentando até o deploy chegar.
 */
export class UnknownEventTypeError extends Error {
  constructor(eventType: string) {
    super(`Tipo de evento não suportado: ${eventType}`);
    this.name = "UnknownEventTypeError";
  }
}

export const supportedSyncEventTypes = Object.keys(handlers);

export async function applySyncEvent(tx: Tx, event: IncomingSyncEvent, ctx: ApplyContext) {
  const handler = handlers[event.eventType];
  if (!handler) throw new UnknownEventTypeError(event.eventType);
  await handler(tx, event, ctx);
  // createdAt da auditoria é a hora do SERVIDOR (default now()); a hora que o dispositivo alegou vai em `after`
  await tx.auditLog.create({
    data: { organizationId: ctx.organizationId, userId: ctx.userId, action: `sync.${event.eventType}`, entity: event.entityType, entityId: event.entityId, after: { deviceId: ctx.deviceId, eventId: event.id, deviceCreatedAt: event.createdAt } as Prisma.InputJsonValue },
  });
}
