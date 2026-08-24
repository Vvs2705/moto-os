import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { canTransitionWorkOrder, reopenableWorkOrderStatuses, workOrderStatuses } from "@/packages/domain/src";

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

export type ApplyContext = { organizationId: string; deviceId: string; userId: string };

const cents = (value: number) => (value / 100).toFixed(2);
const thousandths = (value: number) => (value / 1000).toFixed(3);
const int = z.number().int();
const uuid = z.string().uuid();
const optionalText = z.string().nullish();
const status = z.enum(workOrderStatuses);

// Each handler applies ONE local event to Postgres inside the push transaction. Throwing => event REJECTED (recorded, never retried
// blindly by the server; the client keeps it in ERROR with the message). organization_id always comes from the authenticated token.
const handlers: Record<string, (tx: Tx, event: IncomingSyncEvent, ctx: ApplyContext) => Promise<void>> = {
  async CustomerCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, name: z.string().min(1), document: optionalText, phone: optionalText, whatsapp: optionalText, email: optionalText, address: optionalText, city: optionalText, notes: optionalText, marketingConsent: z.boolean().default(false) }).parse(event.payload);
    await tx.customer.create({ data: { id: p.id, organizationId: ctx.organizationId, name: p.name, document: p.document, phone: p.phone, whatsapp: p.whatsapp, email: p.email, address: p.address, city: p.city, notes: p.notes, marketingConsent: p.marketingConsent, createdAt: new Date(event.createdAt) } });
  },

  async CustomerUpdated(tx, event, ctx) {
    const p = z.object({
      baseVersion: int.positive(), resultVersion: int.positive(),
      patch: z.object({ name: z.string().min(1).optional(), document: optionalText, phone: optionalText, whatsapp: optionalText, email: optionalText, address: optionalText, city: optionalText, notes: optionalText, marketingConsent: z.boolean().optional() }).strict(),
    }).parse(event.payload);
    const row = await assertOwned(tx.customer.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Cliente não encontrado.");
    if (row.syncVersion !== p.baseVersion) throw new Error(`Conflito: cliente está na versão ${row.syncVersion}, evento partiu da ${p.baseVersion}.`);
    await tx.customer.update({ where: { id: row.id }, data: { ...p.patch, syncVersion: p.resultVersion } });
  },

  async VehicleUpdated(tx, event, ctx) {
    const p = z.object({
      baseVersion: int.positive(), resultVersion: int.positive(),
      patch: z.object({ brand: z.string().min(1).optional(), model: z.string().min(1).optional(), plate: optionalText, chassis: optionalText, modelYear: int.nullish(), color: optionalText, currentKm: int.nonnegative().optional(), notes: optionalText }).strict(),
    }).parse(event.payload);
    const row = await assertOwned(tx.vehicle.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Moto não encontrada.");
    if (row.syncVersion !== p.baseVersion) throw new Error(`Conflito: moto está na versão ${row.syncVersion}, evento partiu da ${p.baseVersion}.`);
    await tx.vehicle.update({ where: { id: row.id }, data: { ...p.patch, syncVersion: p.resultVersion } });
  },

  async ProductUpdated(tx, event, ctx) {
    const p = z.object({
      baseVersion: int.positive(), resultVersion: int.positive(),
      patch: z.object({ name: z.string().min(1).optional(), barcode: optionalText, oemCode: optionalText, category: optionalText, brand: optionalText, unit: z.string().min(1).optional(), location: optionalText, costCents: int.nonnegative().optional(), priceCents: int.nonnegative().optional(), minStockThousandths: int.nonnegative().optional(), active: z.boolean().optional() }).strict(),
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
        syncVersion: p.resultVersion,
      },
    });
  },

  async VehicleCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, customerId: z.string(), brand: z.string().min(1), model: z.string().min(1), plate: optionalText, chassis: optionalText, modelYear: int.nullish(), color: optionalText, currentKm: int.default(0), notes: optionalText }).parse(event.payload);
    await assertOwned(tx.customer.findFirst({ where: { id: p.customerId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    await tx.vehicle.create({ data: { id: p.id, organizationId: ctx.organizationId, customerId: p.customerId, brand: p.brand, model: p.model, plate: p.plate, chassis: p.chassis, modelYear: p.modelYear, color: p.color, currentKm: p.currentKm, notes: p.notes, createdAt: new Date(event.createdAt) } });
  },

  async ProductCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, sku: z.string().min(1), name: z.string().min(1), costCents: int.nonnegative(), priceCents: int.nonnegative(), barcode: optionalText, oemCode: optionalText, category: optionalText, brand: optionalText, unit: z.string().default("UN"), location: optionalText, minStockThousandths: int.default(0) }).parse(event.payload);
    await tx.product.create({ data: { id: p.id, organizationId: ctx.organizationId, sku: p.sku, name: p.name, cost: cents(p.costCents), price: cents(p.priceCents), barcode: p.barcode, oemCode: p.oemCode, category: p.category, brand: p.brand, unit: p.unit, location: p.location, minStock: thousandths(p.minStockThousandths), createdAt: new Date(event.createdAt) } });
  },

  async WorkOrderCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, customerId: z.string(), vehicleId: z.string(), entryKm: int.nonnegative(), complaint: optionalText, quoteId: optionalText, expectedAt: optionalText, number: z.string().min(1), status, userId: z.string(), historyId: uuid }).parse(event.payload);
    await assertOwned(tx.vehicle.findFirst({ where: { id: p.vehicleId, customerId: p.customerId, organizationId: ctx.organizationId } }), "Cliente/moto inválido.");
    await tx.workOrder.create({
      data: {
        id: p.id, organizationId: ctx.organizationId, customerId: p.customerId, vehicleId: p.vehicleId, quoteId: p.quoteId ?? undefined, number: p.number, status: p.status, entryKm: p.entryKm, complaint: p.complaint,
        expectedAt: p.expectedAt ? new Date(p.expectedAt) : undefined, entryAt: new Date(event.createdAt), createdAt: new Date(event.createdAt),
        statusHistory: { create: { id: p.historyId, toStatus: p.status, userId: p.userId, createdAt: new Date(event.createdAt) } },
      },
    });
  },

  async WorkOrderStatusChanged(tx, event, ctx) {
    const p = z.object({ from: status, to: status, userId: z.string(), note: optionalText, historyId: uuid }).parse(event.payload);
    const wo = await assertOwned(tx.workOrder.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "OS não encontrada.");
    if (wo.status !== p.from) throw new Error(`Conflito: OS está em ${wo.status}, evento esperava ${p.from}.`);
    if (!canTransitionWorkOrder(p.from, p.to)) throw new Error(`Transição inválida: ${p.from} -> ${p.to}`);
    const when = new Date(event.createdAt);
    await tx.workOrder.update({ where: { id: wo.id }, data: { status: p.to, completedAt: p.to === "COMPLETED" ? when : wo.completedAt, deliveredAt: p.to === "DELIVERED" ? when : wo.deliveredAt } });
    await tx.workOrderStatusHistory.create({ data: { id: p.historyId, workOrderId: wo.id, fromStatus: p.from, toStatus: p.to, userId: p.userId, note: p.note, createdAt: when } });
  },

  async WorkOrderReopened(tx, event, ctx) {
    const p = z.object({ from: status, to: z.literal("IN_PROGRESS"), reason: z.string().min(5), userId: z.string(), historyId: uuid }).parse(event.payload);
    const wo = await assertOwned(tx.workOrder.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "OS não encontrada.");
    if (wo.status !== p.from) throw new Error(`Conflito: OS está em ${wo.status}, reabertura partia de ${p.from}.`);
    if (!reopenableWorkOrderStatuses.includes(p.from)) throw new Error(`OS em ${p.from} não pode ser reaberta.`);
    const when = new Date(event.createdAt);
    await tx.workOrder.update({ where: { id: wo.id }, data: { status: "IN_PROGRESS", completedAt: null, deliveredAt: null } });
    await tx.workOrderStatusHistory.create({ data: { id: p.historyId, workOrderId: wo.id, fromStatus: p.from, toStatus: "IN_PROGRESS", userId: p.userId, note: `Reabertura: ${p.reason}`, createdAt: when } });
  },

  async ChecklistCompleted(tx, event, ctx) {
    const p = z.object({ id: uuid, workOrderId: z.string(), userId: z.string(), payload: z.record(z.string(), z.unknown()), templateName: z.string().default("Entrada padrão"), signedName: optionalText }).parse(event.payload);
    await assertOwned(tx.workOrder.findFirst({ where: { id: p.workOrderId, organizationId: ctx.organizationId } }), "OS inválida.");
    await tx.checklistEntry.create({ data: { id: p.id, organizationId: ctx.organizationId, workOrderId: p.workOrderId, userId: p.userId, templateName: p.templateName, payload: p.payload as Prisma.InputJsonValue, signedName: p.signedName, createdAt: new Date(event.createdAt) } });
  },

  async QuoteCreated(tx, event, ctx) {
    const item = z.object({ type: z.enum(["SERVICE", "PART", "SUPPLY"]), description: z.string().min(1), productId: optionalText, quantityThousandths: int.positive(), unitPriceCents: int.nonnegative(), discountCents: int.default(0) });
    const p = z.object({ id: uuid, customerId: z.string(), vehicleId: z.string(), number: z.string().min(1), totalCents: int, validUntil: z.string(), notes: optionalText, items: z.array(item).min(1) }).parse(event.payload);
    await assertOwned(tx.vehicle.findFirst({ where: { id: p.vehicleId, customerId: p.customerId, organizationId: ctx.organizationId } }), "Cliente/moto inválido.");
    const items: Prisma.QuoteItemCreateWithoutQuoteInput[] = [];
    for (const i of p.items) {
      let unitCost = "0.00";
      if (i.productId) {
        const product = await assertOwned(tx.product.findFirst({ where: { id: i.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
        unitCost = product.cost.toString();
      }
      items.push({ version: 1, type: i.type, description: i.description, quantity: thousandths(i.quantityThousandths), unitPrice: cents(i.unitPriceCents), unitCost, discount: cents(i.discountCents), product: i.productId ? { connect: { id: i.productId } } : undefined });
    }
    await tx.quote.create({ data: { id: p.id, organizationId: ctx.organizationId, customerId: p.customerId, vehicleId: p.vehicleId, number: p.number, total: cents(p.totalCents), validUntil: new Date(p.validUntil), notes: p.notes, createdAt: new Date(event.createdAt), items: { create: items } } });
  },

  async QuoteVersionCreated(tx, event, ctx) {
    const item = z.object({ type: z.enum(["SERVICE", "PART", "SUPPLY"]), description: z.string().min(1), productId: optionalText, quantityThousandths: int.positive(), unitPriceCents: int.nonnegative(), discountCents: int.default(0) });
    const p = z.object({ quoteVersion: int.min(2), items: z.array(item).min(1), totalCents: int, userId: z.string(), baseVersion: int.positive(), resultVersion: int.positive() }).parse(event.payload);
    const quote = await assertOwned(tx.quote.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Orçamento não encontrado.");
    if (quote.status !== "DRAFT" && quote.status !== "SENT") throw new Error(`Conflito: orçamento já está ${quote.status}.`);
    if (p.quoteVersion !== quote.currentVersion + 1) throw new Error(`Conflito: versão de orçamento ${p.quoteVersion} não sucede a atual ${quote.currentVersion}.`);
    for (const i of p.items) {
      let unitCost = "0.00";
      if (i.productId) {
        const product = await assertOwned(tx.product.findFirst({ where: { id: i.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
        unitCost = product.cost.toString();
      }
      await tx.quoteItem.create({ data: { quoteId: quote.id, version: p.quoteVersion, type: i.type, description: i.description, productId: i.productId ?? undefined, quantity: thousandths(i.quantityThousandths), unitPrice: cents(i.unitPriceCents), unitCost, discount: cents(i.discountCents) } });
    }
    await tx.quote.update({ where: { id: quote.id }, data: { currentVersion: p.quoteVersion, total: cents(p.totalCents) } });
  },

  async QuoteApproved(tx, event, ctx) {
    const p = z.object({
      approvedVersion: int.positive(), channel: z.string().min(1), userId: z.string(), approvedAt: z.string(),
      workOrder: z.object({ id: uuid, number: z.string().min(1), historyId: uuid, entryKm: int.nonnegative() }),
      reservations: z.array(z.object({ id: uuid, productId: z.string(), quantityThousandths: int.positive() })),
      receivable: z.object({ id: uuid, amountCents: int.nonnegative() }),
    }).parse(event.payload);
    const quote = await assertOwned(tx.quote.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId }, include: { items: true } }), "Orçamento não encontrado.");
    if (quote.status !== "DRAFT" && quote.status !== "SENT") throw new Error(`Conflito: orçamento já está ${quote.status}.`);
    const when = new Date(p.approvedAt);
    await tx.quote.update({ where: { id: quote.id }, data: { status: "APPROVED", approvedVersion: p.approvedVersion, approvedAt: when, approvalChannel: p.channel } });
    await tx.workOrder.create({
      data: {
        id: p.workOrder.id, organizationId: ctx.organizationId, customerId: quote.customerId, vehicleId: quote.vehicleId, quoteId: quote.id, number: p.workOrder.number, status: "APPROVED", entryKm: p.workOrder.entryKm, total: quote.total, entryAt: when, createdAt: when,
        items: { create: quote.items.filter((i) => i.version === p.approvedVersion).map((i) => ({ type: i.type, description: i.description, productId: i.productId, quantity: i.quantity, unitPrice: i.unitPrice, unitCost: i.unitCost })) },
        statusHistory: { create: { id: p.workOrder.historyId, toStatus: "APPROVED", userId: p.userId, note: "OS criada a partir de orçamento aprovado", createdAt: when } },
      },
    });
    for (const r of p.reservations) {
      await tx.stockReservation.create({ data: { id: r.id, organizationId: ctx.organizationId, productId: r.productId, quoteId: quote.id, quantity: thousandths(r.quantityThousandths), createdAt: when } });
    }
    await tx.financialAccount.create({ data: { id: p.receivable.id, organizationId: ctx.organizationId, customerId: quote.customerId, type: "RECEIVABLE", description: `OS ${p.workOrder.number}`, amount: cents(p.receivable.amountCents), dueDate: when, originType: "WORK_ORDER", originId: p.workOrder.id, createdAt: when } });
  },

  async PartSaleCreated(tx, event, ctx) {
    const item = z.object({ productId: z.string(), quantityThousandths: int.positive(), unitPriceCents: int.nonnegative(), unitCostCents: int.nonnegative(), movementId: uuid, description: z.string().optional() });
    const p = z.object({
      id: uuid, number: z.string().min(1), customerId: optionalText, totalCents: int.nonnegative(), paymentMethod: z.string().min(1), note: optionalText, userId: z.string(),
      items: z.array(item).min(1),
      receivable: z.object({ id: uuid, amountCents: int.nonnegative(), paid: z.boolean() }),
      paymentId: z.string().uuid().nullable(), cashMovementId: z.string().uuid().nullable(), cashSessionId: z.string().uuid().nullable(),
    }).parse(event.payload);
    if (p.customerId) await assertOwned(tx.customer.findFirst({ where: { id: p.customerId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    const when = new Date(event.createdAt);

    // a venda avulsa vira ledger: um movimento negativo por item, mais o financeiro
    for (const i of p.items) {
      await assertOwned(tx.product.findFirst({ where: { id: i.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
      await tx.stockMovement.create({ data: { id: i.movementId, organizationId: ctx.organizationId, productId: i.productId, type: "POS_SALE", quantity: thousandths(-i.quantityThousandths), unitCost: cents(i.unitCostCents), reference: p.number, userId: p.userId, createdAt: when } });
    }
    await tx.financialAccount.create({ data: { id: p.receivable.id, organizationId: ctx.organizationId, customerId: p.customerId ?? undefined, type: "RECEIVABLE", description: `Venda ${p.number}`, amount: cents(p.receivable.amountCents), dueDate: when, paidAt: p.receivable.paid ? when : null, status: p.receivable.paid ? "PAID" : "OPEN", originType: "PART_SALE", originId: p.id, createdAt: when } });
    if (p.paymentId) {
      await tx.payment.create({ data: { id: p.paymentId, organizationId: ctx.organizationId, financialAccountId: p.receivable.id, amount: cents(p.receivable.amountCents), method: p.paymentMethod, userId: p.userId, createdAt: when } });
    }
    if (p.cashMovementId && p.cashSessionId) {
      const session = await assertOwned(tx.cashSession.findFirst({ where: { id: p.cashSessionId, organizationId: ctx.organizationId } }), "Caixa inválido.");
      await tx.cashMovement.create({ data: { id: p.cashMovementId, cashSessionId: session.id, type: "SALE", description: `Venda ${p.number}`, amount: cents(p.receivable.amountCents), userId: p.userId, createdAt: when } });
    }
  },

  async StockMovementCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, productId: z.string(), workOrderId: optionalText, type: z.enum(["PURCHASE", "WORK_ORDER_CONSUMPTION", "POS_SALE", "RETURN", "WARRANTY", "ADJUSTMENT", "LOSS", "TRANSFER", "INVENTORY"]), quantityThousandths: int.refine((v) => v !== 0), unitCostCents: int.nonnegative(), reference: optionalText, note: optionalText, userId: z.string() }).parse(event.payload);
    await assertOwned(tx.product.findFirst({ where: { id: p.productId, organizationId: ctx.organizationId } }), "Produto inválido.");
    await tx.stockMovement.create({ data: { id: p.id, organizationId: ctx.organizationId, productId: p.productId, workOrderId: p.workOrderId ?? undefined, type: p.type, quantity: thousandths(p.quantityThousandths), unitCost: cents(p.unitCostCents), reference: p.reference, note: p.note, userId: p.userId, createdAt: new Date(event.createdAt) } });
    if (p.type === "WORK_ORDER_CONSUMPTION" && p.workOrderId) {
      const wo = await tx.workOrder.findFirst({ where: { id: p.workOrderId, organizationId: ctx.organizationId } });
      if (wo?.quoteId) await tx.stockReservation.updateMany({ where: { organizationId: ctx.organizationId, quoteId: wo.quoteId, productId: p.productId, active: true }, data: { active: false, releasedAt: new Date(event.createdAt) } });
    }
  },

  async StockReserved(tx, event, ctx) {
    const p = z.object({ id: uuid, productId: z.string(), quoteId: z.string(), quantityThousandths: int.positive() }).parse(event.payload);
    await assertOwned(tx.quote.findFirst({ where: { id: p.quoteId, organizationId: ctx.organizationId } }), "Orçamento inválido.");
    await tx.stockReservation.create({ data: { id: p.id, organizationId: ctx.organizationId, productId: p.productId, quoteId: p.quoteId, quantity: thousandths(p.quantityThousandths), createdAt: new Date(event.createdAt) } });
  },

  async FinancialAccountCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, type: z.enum(["RECEIVABLE", "PAYABLE"]), description: z.string().min(1), amountCents: int.positive(), dueDate: z.string(), customerId: optionalText, originType: optionalText, originId: optionalText }).parse(event.payload);
    // isolamento de tenant: o cliente referenciado tem de ser da mesma organização do token
    if (p.customerId) await assertOwned(tx.customer.findFirst({ where: { id: p.customerId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    await tx.financialAccount.create({ data: { id: p.id, organizationId: ctx.organizationId, type: p.type, description: p.description, amount: cents(p.amountCents), dueDate: new Date(p.dueDate.length === 10 ? `${p.dueDate}T12:00:00Z` : p.dueDate), customerId: p.customerId ?? undefined, originType: p.originType, originId: p.originId, createdAt: new Date(event.createdAt) } });
  },

  async PaymentReceived(tx, event, ctx) {
    const p = z.object({ id: uuid, accountId: z.string(), amountCents: int.positive(), method: z.string().min(1), userId: z.string(), note: optionalText, receivedAt: z.string() }).parse(event.payload);
    const account = await assertOwned(tx.financialAccount.findFirst({ where: { id: p.accountId, organizationId: ctx.organizationId } }), "Conta inválida.");
    if (account.status !== "OPEN") throw new Error(`Conflito: conta está ${account.status}.`);
    await tx.payment.create({ data: { id: p.id, organizationId: ctx.organizationId, financialAccountId: account.id, amount: cents(p.amountCents), method: p.method, userId: p.userId, note: p.note, createdAt: new Date(p.receivedAt) } });
    await tx.financialAccount.update({ where: { id: account.id }, data: { status: "PAID", paidAt: new Date(p.receivedAt) } });
  },

  async PaymentReversed(tx, event, ctx) {
    const p = z.object({ id: uuid, paymentId: z.string(), accountId: z.string(), amountCents: int.negative(), userId: z.string(), note: optionalText, reversedAt: z.string() }).parse(event.payload);
    const original = await assertOwned(tx.payment.findFirst({ where: { id: p.paymentId, organizationId: ctx.organizationId } }), "Pagamento não encontrado.");
    if (await tx.payment.findFirst({ where: { reversesPaymentId: original.id } })) throw new Error("Pagamento já estornado.");
    await tx.payment.create({ data: { id: p.id, organizationId: ctx.organizationId, financialAccountId: original.financialAccountId, amount: cents(p.amountCents), method: original.method, reversesPaymentId: original.id, userId: p.userId, note: p.note, createdAt: new Date(p.reversedAt) } });
    await tx.financialAccount.update({ where: { id: original.financialAccountId }, data: { status: "OPEN", paidAt: null } });
  },

  async WorkOrderNotesUpdated(tx, event, ctx) {
    // Observação do mecânico: dado interno da oficina. Sobe para a nuvem para não se perder
    // na troca de máquina, mas NUNCA é exposto pelo portal do cliente (ver app/api/portal).
    const p = z.object({
      baseVersion: int.positive(), resultVersion: int.positive(),
      mechanicNotes: optionalText, mechanicUserId: optionalText, mechanicName: optionalText,
      userId: z.string(),
    }).parse(event.payload);
    const row = await assertOwned(tx.workOrder.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "OS não encontrada.");
    // ponytail: WorkOrder não tem coluna de versão no servidor — os outros handlers de OS
    // guardam pelo status. O guard otimista de versão roda no dispositivo (work_orders.version).
    // Se um dia duas bancadas editarem a MESMA observação em paralelo, aí sim vale a coluna syncVersion.
    await tx.workOrder.update({
      where: { id: row.id },
      data: { mechanicNotes: p.mechanicNotes ?? null, mechanicUserId: p.mechanicUserId ?? null, mechanicName: p.mechanicName ?? null },
    });
  },

  async CashOpened(tx, event, ctx) {
    const p = z.object({ id: uuid, openingAmountCents: int.nonnegative(), userId: z.string(), openedAt: z.string() }).parse(event.payload);
    await tx.cashSession.create({ data: { id: p.id, organizationId: ctx.organizationId, openedById: p.userId, openingAmount: cents(p.openingAmountCents), openedAt: new Date(p.openedAt) } });
  },

  async CashMovementCreated(tx, event, ctx) {
    const p = z.object({ id: uuid, cashSessionId: z.string(), type: z.enum(["SALE", "RECEIPT", "WITHDRAWAL", "SUPPLY", "EXPENSE", "CORRECTION"]), description: z.string().min(1), amountCents: int.refine((v) => v !== 0), userId: z.string() }).parse(event.payload);
    const session = await assertOwned(tx.cashSession.findFirst({ where: { id: p.cashSessionId, organizationId: ctx.organizationId } }), "Caixa inválido.");
    if (session.closedAt && session.closedAt < new Date(event.createdAt)) throw new Error("Caixa já fechado.");
    await tx.cashMovement.create({ data: { id: p.id, cashSessionId: session.id, type: p.type, description: p.description, amount: cents(p.amountCents), userId: p.userId, createdAt: new Date(event.createdAt) } });
  },

  async CashClosed(tx, event, ctx) {
    const p = z.object({ closedAt: z.string(), closingCountedCents: int.nonnegative(), userId: z.string() }).parse(event.payload);
    const session = await assertOwned(tx.cashSession.findFirst({ where: { id: event.entityId, organizationId: ctx.organizationId } }), "Caixa inválido.");
    if (session.closedAt) throw new Error("Caixa já fechado.");
    await tx.cashSession.update({ where: { id: session.id }, data: { closedAt: new Date(p.closedAt), closedById: p.userId, closingCounted: cents(p.closingCountedCents) } });
  },

  async FileQueued(tx, event, ctx) {
    const p = z.object({ id: uuid, entityType: z.string(), entityId: z.string(), category: z.string(), localPath: z.string(), mimeType: z.string(), originalName: z.string(), sizeBytes: int.nonnegative(), userId: z.string(), visibleToCustomer: z.boolean().default(false) }).parse(event.payload);
    // a entidade anexada tem de pertencer à organização do token
    if (p.entityType === "WorkOrder") await assertOwned(tx.workOrder.findFirst({ where: { id: p.entityId, organizationId: ctx.organizationId } }), "OS inválida.");
    else if (p.entityType === "Customer") await assertOwned(tx.customer.findFirst({ where: { id: p.entityId, organizationId: ctx.organizationId } }), "Cliente inválido.");
    else if (p.entityType === "Vehicle") await assertOwned(tx.vehicle.findFirst({ where: { id: p.entityId, organizationId: ctx.organizationId } }), "Moto inválida.");
    // Binary upload happens through /api/v1/sync/files; until then the record points at the device-local copy.
    await tx.media.create({ data: { id: p.id, organizationId: ctx.organizationId, entityType: p.entityType, entityId: p.entityId, category: p.category, url: `device://${ctx.deviceId}/${p.localPath}`, mimeType: p.mimeType, originalName: p.originalName, sizeBytes: p.sizeBytes, visibleToCustomer: p.visibleToCustomer, uploadedById: p.userId, createdAt: new Date(event.createdAt) } });
  },
};

async function assertOwned<T>(query: Promise<T | null>, message: string): Promise<T> {
  const row = await query;
  if (!row) throw new Error(message);
  return row;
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
  const userId = typeof (event.payload as { userId?: unknown })?.userId === "string" ? (event.payload as { userId: string }).userId : ctx.userId;
  await tx.auditLog.create({
    data: { organizationId: ctx.organizationId, userId, action: `sync.${event.eventType}`, entity: event.entityType, entityId: event.entityId, after: { deviceId: ctx.deviceId, eventId: event.id } as Prisma.InputJsonValue, createdAt: new Date(event.createdAt) },
  });
}
