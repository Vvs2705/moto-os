import { createHash } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { hitRateLimit } from "@/lib/rate-limit-db";
import { buildPortalTimeline, isPartNature, isValidCpf, maskCpf, maskName, maskPlate, onlyDigits, partNatureLabels, portalHeadline } from "@/packages/domain/src";

/**
 * POST /api/portal/consulta — rota PÚBLICA do portal do cliente.
 *
 * Autenticação fraca por natureza (CPF + número da OS), então cada decisão aqui é defensiva:
 *  - só responde se o CPF pertencer ao cliente DAQUELA OS (os dois têm de casar);
 *  - resposta idêntica para "não existe", "CPF errado" e "OS de outro cliente" — sem enumeração;
 *  - devolve o mínimo: etapa do serviço, moto, datas e valor aprovado;
 *  - NUNCA devolve: observação do mecânico, custo/margem de peça, telefone, endereço,
 *    e-mail, outras OS do cliente ou dados de outro cliente.
 * Limite de requisições em duas camadas: o middleware (10/min por IP, memória de cada instância) e,
 * aqui, o contador compartilhado no Postgres (30/h por IP e 20/h por CPF) — o número da OS é
 * sequencial, então com CPF conhecido a força bruta é só percorrer números.
 */

const bodySchema = z.object({
  cpf: z.string().min(11).max(20),
  workOrderNumber: z.string().min(3).max(40),
  // opcional: quando a consulta vem da landing de uma oficina (moto-os.com/<slug>), escopa a
  // busca àquela organização e mata a ambiguidade cross-tenant do número de OS. Sem slug, retrocompat.
  slug: z.string().min(1).max(40).optional(),
});

const NOT_FOUND = { error: "Não encontramos uma ordem de serviço com esse CPF e número. Confira os dados com a oficina." };
const TOO_MANY = { error: "Muitas consultas. Tente novamente mais tarde." };

// Último salto do X-Forwarded-For: o IP que a borda (Vercel) realmente viu — o primeiro é forjável pelo cliente.
const clientIp = (request: Request) =>
  request.headers.get("x-forwarded-for")?.split(",").map((v) => v.trim()).filter(Boolean).pop() || request.headers.get("x-real-ip")?.trim() || "local";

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

  // Antes de tocar nos dados: 30/h por IP e 20/h por CPF. Só o hash do CPF vai para a tabela — CPF nunca em log/banco auxiliar.
  const ip = clientIp(request);
  const cpfKey = `portal:cpf:${createHash("sha256").update(cpf).digest("hex")}`;
  if (!(await hitRateLimit(`portal:ip:${ip}`, 30, 3600)) || !(await hitRateLimit(cpfKey, 20, 3600))) {
    return Response.json(TOO_MANY, { status: 429 });
  }

  // Landing por oficina: resolve a org pelo slug e escopa a busca. Só oficina publicada conta;
  // slug inexistente/despublicado devolve o MESMO 404 não-enumerável (não vaza se a oficina existe).
  let organizationId: string | undefined;
  if (parsed.slug) {
    const org = await db.organization.findFirst({ where: { slug: parsed.slug, publicEnabled: true }, select: { id: true } });
    if (!org) return Response.json(NOT_FOUND, { status: 404 });
    organizationId = org.id;
  }

  // `number` só é único POR organização (@@unique([organizationId, number])): duas oficinas no mesmo
  // SaaS geram "OS-2026-000001". Sem escopo de tenant, findFirst devolvia a OS de qualquer uma delas —
  // um cliente das duas (mesmo CPF) via a moto, as peças e o valor da oficina errada. O CPF é o vínculo:
  // busca as candidatas e fica com a do cliente que casa.
  const candidates = await db.workOrder.findMany({
    where: { number, ...(organizationId ? { organizationId } : {}) },
    orderBy: { entryAt: "desc" },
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
  // ponytail: se a MESMA pessoa tiver o mesmo número de OS em duas oficinas, vence a entrada mais
  // recente. Some com a ambiguidade dando à oficina um prefixo próprio no número da OS.
  const workOrder = candidates.find((w) => onlyDigits(w.customer.document ?? "") === cpf);
  if (!workOrder) {
    return Response.json(NOT_FOUND, { status: 404 });
  }

  // Trilha de quem consultou o quê (só no sucesso, sem CPF nem nome). Auditoria fora do ar não nega a consulta ao cliente.
  await audit({ organizationId: workOrder.organizationId, action: "portal.consulta", entity: "WorkOrder", entityId: workOrder.id, ip }).catch(() => undefined);

  const partsReplacedAt = workOrder.stockMovements[0]?.createdAt?.toISOString() ?? null;
  const timeline = buildPortalTimeline({
    currentStatus: workOrder.status,
    history: workOrder.statusHistory.map((h) => ({ toStatus: h.toStatus, createdAt: h.createdAt.toISOString() })),
    partsReplacedAt,
  });

  const finished = workOrder.status === "READY" || workOrder.status === "DELIVERED" || workOrder.status === "COMPLETED";

  // Natureza da peça é informação do consumidor (CDC art. 6º III): expõe o RÓTULO legível.
  // NUNCA sai a autorização (parts_authorization) nem quem autorizou — é PII num endpoint de auth fraca.
  const natureLabel = (n: string | null | undefined) => (isPartNature(n) ? partNatureLabels[n] : null);
  // partsReplaced vem do ledger de movimentos; a natureza mora no item da OS, casada pelo produto.
  const natureByProduct = new Map(workOrder.items.filter((i) => i.productId).map((i) => [i.productId, i.nature]));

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
      // LGPD: nome de funcionário num endpoint de autenticação fraca monta a escala da oficina.
      // O cliente só precisa saber quem cuida da moto dele, não o sobrenome inteiro do mecânico.
      mechanicName: workOrder.mechanicName ? maskName(workOrder.mechanicName) : null,
    },
    customer: { name: maskName(workOrder.customer.name), document: maskCpf(workOrder.customer.document ?? "") },
    vehicle: { brand: workOrder.vehicle.brand, model: workOrder.vehicle.model, plate: maskPlate(workOrder.vehicle.plate), modelYear: workOrder.vehicle.modelYear },
    shop: workOrder.organization,
    timeline,
    // itens só depois de concluído — antes disso o cliente vê etapa, não fatura
    items: finished
      ? workOrder.items.map((i) => ({ type: i.type, description: i.description, quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(), nature: natureLabel(i.nature) }))
      : [],
    partsReplaced: workOrder.stockMovements.map((m) => ({ name: m.product.name, quantity: m.quantity.abs().toString(), at: m.createdAt.toISOString(), nature: natureLabel(natureByProduct.get(m.productId)) })),
  });
}
