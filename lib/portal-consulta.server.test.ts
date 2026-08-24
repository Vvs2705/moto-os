import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `number` da OS só é único POR organização. Sem escopo de tenant, o portal público devolvia a OS
 * de outra oficina para um cliente que existe nas duas (mesmo CPF) — moto, peças e valor do
 * concorrente. E devolvia o nome inteiro do mecânico, dado pessoal de funcionário (LGPD).
 */
const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ db: { workOrder: { findMany: (...a: unknown[]) => findMany(...a) } } }));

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
    body: JSON.stringify({ cpf, workOrderNumber: "OS-2026-000001" }),
  }));

beforeEach(() => findMany.mockReset());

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
});
