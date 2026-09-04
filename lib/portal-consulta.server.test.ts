import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `number` da OS só é único POR organização. Sem escopo de tenant, o portal público devolvia a OS
 * de outra oficina para um cliente que existe nas duas (mesmo CPF) — moto, peças e valor do
 * concorrente. E devolvia o nome inteiro do mecânico, dado pessoal de funcionário (LGPD).
 */
const findMany = vi.fn();
const queryRaw = vi.fn(); // contador do rate limit compartilhado (lib/rate-limit-db)
const auditCreate = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    workOrder: { findMany: (...a: unknown[]) => findMany(...a) },
    auditLog: { create: (...a: unknown[]) => auditCreate(...a) },
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
  },
}));

const { POST } = await import("@/app/api/portal/consulta/route");

const CPF_CLIENTE = "52998224725"; // CPF válido nos dígitos verificadores
const CPF_OUTRO = "11144477735";

function workOrder(over: { organizationId: string; document: string; mechanicName?: string | null }) {
  const at = new Date("2026-08-20T10:00:00.000Z");
  return {
    organizationId: over.organizationId,
    number: "OS-2026-000001",
    status: "IN_PROGRESS",
    entryAt: at,
    completedAt: null,
    deliveredAt: null,
    complaint: "Barulho no motor",
    total: { toString: () => "450.00" },
    mechanicName: over.mechanicName ?? null,
    customer: { name: `Cliente ${over.organizationId}`, document: over.document },
    vehicle: { brand: "Honda", model: "CG 160", plate: "ABC1D23", modelYear: 2024 },
    organization: { name: `Oficina ${over.organizationId}`, phone: null, whatsapp: null, address: null },
    statusHistory: [{ toStatus: "OPEN", createdAt: at }],
    items: [],
    stockMovements: [],
  };
}

const consulta = (cpf: string) =>
  POST(new Request("http://localhost/api/portal/consulta", {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    body: JSON.stringify({ cpf, workOrderNumber: "OS-2026-000001" }),
  }));

beforeEach(() => {
  findMany.mockReset();
  queryRaw.mockReset().mockResolvedValue([{ count: 1 }]);
  auditCreate.mockReset().mockResolvedValue({});
});

describe("portal do cliente", () => {
  it("devolve a OS da oficina do CPF consultado, não a homônima de outro tenant", async () => {
    // a oficina concorrente vem primeiro na lista: com findFirst era ela que vazava
    findMany.mockResolvedValue([
      workOrder({ organizationId: "oficina-concorrente", document: CPF_OUTRO }),
      workOrder({ organizationId: "oficina-do-cliente", document: CPF_CLIENTE }),
    ]);

    const body = await (await consulta(CPF_CLIENTE)).json();
    expect(body.shop.name).toBe("Oficina oficina-do-cliente");
  });

  it("mantém o mesmo 404 quando nenhuma candidata casa com o CPF", async () => {
    findMany.mockResolvedValue([workOrder({ organizationId: "oficina-concorrente", document: CPF_OUTRO })]);

    const response = await consulta(CPF_CLIENTE);
    expect(response.status).toBe(404);
    expect((await response.json()).error).toMatch(/Não encontramos/);
  });

  it("mascara o nome do mecânico", async () => {
    findMany.mockResolvedValue([workOrder({ organizationId: "o-1", document: CPF_CLIENTE, mechanicName: "Marcos Silva Pereira" })]);

    const body = await (await consulta(CPF_CLIENTE)).json();
    expect(body.workOrder.mechanicName).toBe("Marcos S. P.");
  });

  it("responde 429 quando o limite compartilhado estoura, sem tocar nas OS", async () => {
    queryRaw.mockResolvedValue([{ count: 31 }]);

    const response = await consulta(CPF_CLIENTE);
    expect(response.status).toBe(429);
    expect((await response.json()).error).toMatch(/Muitas consultas/);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("limita por IP (último salto do X-Forwarded-For) e por hash do CPF — o CPF nunca vai em claro", async () => {
    findMany.mockResolvedValue([workOrder({ organizationId: "o-1", document: CPF_CLIENTE })]);
    await consulta(CPF_CLIENTE);

    const params = JSON.stringify(queryRaw.mock.calls.map((c) => c.slice(1)));
    expect(params).toContain("portal:ip:10.0.0.1");
    expect(params).toContain("portal:cpf:");
    expect(params).not.toContain(CPF_CLIENTE);
  });

  it("registra portal.consulta na auditoria só no sucesso, com IP e sem CPF nem nome", async () => {
    findMany.mockResolvedValue([workOrder({ organizationId: "oficina-do-cliente", document: CPF_CLIENTE })]);
    await consulta(CPF_CLIENTE);

    expect(auditCreate).toHaveBeenCalledTimes(1);
    const data = auditCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ organizationId: "oficina-do-cliente", action: "portal.consulta", entity: "WorkOrder", ip: "10.0.0.1" });
    expect(JSON.stringify(data)).not.toContain(CPF_CLIENTE);
    expect(JSON.stringify(data)).not.toContain("Cliente oficina-do-cliente");

    auditCreate.mockClear();
    findMany.mockResolvedValue([]);
    expect((await consulta(CPF_CLIENTE)).status).toBe(404);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("auditoria fora do ar não nega a consulta ao cliente", async () => {
    auditCreate.mockRejectedValue(new Error("banco fora"));
    findMany.mockResolvedValue([workOrder({ organizationId: "o-1", document: CPF_CLIENTE })]);

    expect((await consulta(CPF_CLIENTE)).status).toBe(200);
  });
});
