import { z } from "zod";
import { db } from "@/lib/db";
import { buildPortalTimeline, isValidCpf, maskCpf, maskName, maskPlate, onlyDigits, portalHeadline } from "@/packages/domain/src";

/**
 * POST /api/portal/consulta — rota PÚBLICA do portal do cliente.
 *
 * Autenticação fraca por natureza (CPF + número da OS), então cada decisão aqui é defensiva:
 *  - só responde se o CPF pertencer ao cliente DAQUELA OS (os dois têm de casar);
 *  - resposta idêntica para "não existe", "CPF errado" e "OS de outro cliente" — sem enumeração;
 *  - devolve o mínimo: etapa do serviço, moto, datas e valor aprovado;
 *  - NUNCA devolve: observação do mecânico, custo/margem de peça, telefone, endereço,
 *    e-mail, outras OS do cliente ou dados de outro cliente.
 * O limite de requisições vem do middleware (10/min por IP nas rotas de auth/portal).
 */

const bodySchema = z.object({
  cpf: z.string().min(11).max(20),
  workOrderNumber: z.string().min(3).max(40),
});

const NOT_FOUND = { error: "Não encontramos uma ordem de serviço com esse CPF e número. Confira os dados com a oficina." };

export async function POST(request: Request) {
  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return Response.json(NOT_FOUND, { status: 404 });
  }

  const cpf = onlyDigits(parsed.cpf);
  const number = parsed.workOrderNumber.trim().toUpperCase();
  if (!isValidCpf(cpf)) return Response.json(NOT_FOUND, { status: 404 });

  const workOrder = await db.workOrder.findFirst({
    where: { number },
    include: {
      customer: true,
      vehicle: true,
      organization: { select: { name: true, phone: true, whatsapp: true, address: true } },
      statusHistory: { orderBy: { createdAt: "asc" } },
      items: true,
      stockMovements: { where: { type: "WORK_ORDER_CONSUMPTION" }, orderBy: { createdAt: "asc" }, include: { product: { select: { name: true } } } },
    },
  });

  // o vínculo CPF ⇄ OS é a autenticação: sem os dois, é 404 igual para tudo
  if (!workOrder || onlyDigits(workOrder.customer.document ?? "") !== cpf) {
    return Response.json(NOT_FOUND, { status: 404 });
  }

  const partsReplacedAt = workOrder.stockMovements[0]?.createdAt?.toISOString() ?? null;
  const timeline = buildPortalTimeline({
    currentStatus: workOrder.status,
    history: workOrder.statusHistory.map((h) => ({ toStatus: h.toStatus, createdAt: h.createdAt.toISOString() })),
    partsReplacedAt,
  });

  const finished = workOrder.status === "READY" || workOrder.status === "DELIVERED" || workOrder.status === "COMPLETED";

  return Response.json({
    workOrder: {
      number: workOrder.number,
      status: workOrder.status,
      headline: portalHeadline(workOrder.status),
      entryAt: workOrder.entryAt.toISOString(),
      completedAt: workOrder.completedAt?.toISOString() ?? null,
      deliveredAt: workOrder.deliveredAt?.toISOString() ?? null,
      complaint: workOrder.complaint,
      total: workOrder.total.toString(),
      mechanicName: workOrder.mechanicName,
    },
    customer: { name: maskName(workOrder.customer.name), document: maskCpf(workOrder.customer.document ?? "") },
    vehicle: { brand: workOrder.vehicle.brand, model: workOrder.vehicle.model, plate: maskPlate(workOrder.vehicle.plate), modelYear: workOrder.vehicle.modelYear },
    shop: workOrder.organization,
    timeline,
    // itens só depois de concluído — antes disso o cliente vê etapa, não fatura
    items: finished
      ? workOrder.items.map((i) => ({ type: i.type, description: i.description, quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString() }))
      : [],
    partsReplaced: workOrder.stockMovements.map((m) => ({ name: m.product.name, quantity: m.quantity.abs().toString(), at: m.createdAt.toISOString() })),
  });
}
