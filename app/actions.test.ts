import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * MÉDIO da revisão de 2026-09-03: o dono podia anexar à sua oficina um e-mail que já existe em OUTRA oficina
 * (sem consentimento), e a política de senha da equipe divergia da do produto (length<8 em vez do domínio).
 */
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/media-storage", () => ({ mediaUrl: vi.fn(), saveMedia: vi.fn(), storedFileName: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/session", () => ({
  requireSession: async () => ({ userId: "owner", organizationId: "org1", role: (globalThis as { __papel?: string }).__papel ?? "OWNER", name: "Dona" }),
  assertPermission: () => {},
  can: () => true,
}));

const userFindUnique = vi.fn(), userCreate = vi.fn(), membershipUpsert = vi.fn(), accountCreate = vi.fn(), accountFind = vi.fn(), orderFind = vi.fn(), cashFind = vi.fn(), customerFindMany = vi.fn(), customerFind = vi.fn(), vehicleFind = vi.fn(), vehicleFindMany = vi.fn(), consumoCount = vi.fn();
vi.mock("@/lib/db", () => ({ db: {
  cashSession: { findFirst: (...a: unknown[]) => cashFind(...a) },
  customer: { findMany: (...a: unknown[]) => customerFindMany(...a), findFirst: (...a: unknown[]) => customerFind(...a) },
  stockMovement: { count: (...a: unknown[]) => consumoCount(...a) },
  vehicle: { findFirst: (...a: unknown[]) => vehicleFind(...a), findMany: (...a: unknown[]) => vehicleFindMany(...a) },
  financialAccount: { findFirst: (...a: unknown[]) => accountFind(...a) },
  workOrder: { findFirst: (...a: unknown[]) => orderFind(...a) },
  user: { findUnique: (...a: unknown[]) => userFindUnique(...a), create: (...a: unknown[]) => userCreate(...a) },
  organizationUser: { upsert: (...a: unknown[]) => membershipUpsert(...a) },
} }));

// Escrita operacional da web vai pelo sync (lib/sync/web-events.ts); aqui só interessa o evento montado.
vi.mock("@/lib/sync/web-events", async (orig) => ({ ...(await orig<typeof import("@/lib/sync/web-events")>()), applyWebEvents: (...a: unknown[]) => accountCreate(...a) }));

const { anonymizeCustomer, cashMovement, createOrganizationUser, createFinancialAccount, createCustomer, createVehicle, markAccountPaid, transitionOrder, updateCustomer, updateVehicle } = await import("./actions");
const { userErrorMessage } = await import("@/packages/domain/src");

const form = (over: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ name: "João", email: "joao@outra.com.br", password: "Senha@123", role: "MECHANIC", ...over })) fd.set(k, v);
  return fd;
};

beforeEach(() => { for (const m of [userFindUnique, userCreate, membershipUpsert, accountCreate, accountFind, orderFind, cashFind, customerFindMany, customerFind, vehicleFind, vehicleFindMany, consumoCount]) m.mockReset(); });

// A assinatura nao entra nestes testes: as acoes de escrita chamam assertWritable antes de tudo.
vi.mock("@/lib/billing", () => ({ assertWritable: vi.fn(async () => undefined) }));

describe("createOrganizationUser", () => {
  it("recusa e-mail que já existe em outra conta (não anexa sem consentimento)", async () => {
    userFindUnique.mockResolvedValue({ id: "u-alheio", email: "joao@outra.com.br", memberships: [] });
    await expect(createOrganizationUser(form())).rejects.toThrow("Esse e-mail já está em uso em outra conta.");
    expect(userCreate).not.toHaveBeenCalled();
    expect(membershipUpsert).not.toHaveBeenCalled();
  });

  it("quem já é membro desta oficina só tem o papel atualizado", async () => {
    userFindUnique.mockResolvedValue({ id: "u-nosso", memberships: [{ organizationId: "org1", role: "ATTENDANT" }] });
    await createOrganizationUser(form({ role: "MANAGER" }));
    expect(userCreate).not.toHaveBeenCalled();
    expect(membershipUpsert.mock.calls[0][0]).toMatchObject({ update: { role: "MANAGER" } });
  });

  it("e-mail novo cria o usuário e a associação", async () => {
    userFindUnique.mockResolvedValue(null);
    userCreate.mockResolvedValue({ id: "u-novo" });
    await createOrganizationUser(form());
    expect(userCreate).toHaveBeenCalledTimes(1);
    expect(membershipUpsert.mock.calls[0][0]).toMatchObject({ create: { organizationId: "org1", userId: "u-novo", role: "MECHANIC" } });
  });

  it("senha segue a política do domínio (não só tamanho)", async () => {
    userFindUnique.mockResolvedValue(null);
    await expect(createOrganizationUser(form({ password: "abcdefgh" }))).rejects.toThrow(/maiúscula/);
    expect(userFindUnique).not.toHaveBeenCalled();
  });
});

/** ALTO da auditoria de UX 2026-10-23 (W1): "1.500" gravava R$ 1,50 e "1.234,56" virava NaN. */
describe("valor em reais digitado em pt-BR", () => {
  const conta = (amount: string) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ type: "PAYABLE", description: "Aluguel", amount, dueDate: "2026-11-05" })) fd.set(k, v);
    return fd;
  };

  it.each([["1.500", 1500], ["1.234,56", 1234.56], ["150", 150], ["89,90", 89.9]])("%s grava %d", async (digitado, esperado) => {
    accountCreate.mockResolvedValue(undefined);
    await createFinancialAccount(conta(digitado));
    expect(accountCreate.mock.calls[0][1][0].payload.amountCents).toBe(Math.round(esperado * 100));
  });

  it("valor que não é número é recusado com mensagem que chega à tela em produção", async () => {
    const err = await createFinancialAccount(conta("12,34,5")).catch((e) => e);
    expect(userErrorMessage(err.digest)).toMatch(/Valor inválido/);
    expect(accountCreate).not.toHaveBeenCalled();
  });
});

/** ALTO A1 de 2026-10-23: o que se grava na web vira evento de sync, com o payload que o desktop entende. */
describe("escrita da web vira evento de sync", () => {
  const fd = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };

  it("cliente cadastrado na web sai como CustomerCreated da oficina da sessão", async () => {
    await createCustomer(fd({ name: "Maria", phone: "11999990000" }));
    const [actor, [event]] = accountCreate.mock.calls[0];
    expect(actor).toMatchObject({ organizationId: "org1", userId: "owner" });
    expect(event).toMatchObject({ eventType: "CustomerCreated", entityType: "Customer", operation: "CREATE", payload: { name: "Maria", phone: "11999990000" } });
    expect(event.payload.id).toBe(event.entityId);
  });

  it("baixar conta na web registra o pagamento do valor da conta (antes só marcava PAID, sem Payment)", async () => {
    accountFind.mockResolvedValue({ id: "acc-1", status: "OPEN", amount: "350.50" });
    await markAccountPaid(fd({ id: "acc-1", method: "PIX" }));
    const [, [event]] = accountCreate.mock.calls[0];
    expect(event).toMatchObject({ eventType: "PaymentReceived", payload: { accountId: "acc-1", amountCents: 35050, method: "PIX" } });
  });

  // teste de uso de 2026-11-22: dinheiro baixado no Financeiro não chegava ao caixa aberto
  it("baixa em dinheiro com caixa aberto lança o movimento no caixa no mesmo lote", async () => {
    accountFind.mockResolvedValue({ id: "acc-1", status: "OPEN", amount: "114.90", type: "RECEIVABLE", description: "OS OS-2026-000003" });
    cashFind.mockResolvedValue({ id: "cx-1" });
    await markAccountPaid(fd({ id: "acc-1", method: "DINHEIRO" }));
    const [, events] = accountCreate.mock.calls[0];
    expect(events.map((e: { eventType: string }) => e.eventType)).toEqual(["PaymentReceived", "CashMovementCreated"]);
    expect(events[1].payload).toMatchObject({ cashSessionId: "cx-1", type: "RECEIPT", amountCents: 11490 });
  });

  it("conta a pagar quitada em dinheiro sai do caixa; PIX ou caixa fechado não mexem no caixa", async () => {
    accountFind.mockResolvedValue({ id: "acc-2", status: "OPEN", amount: "98.70", type: "PAYABLE", description: "Água" });
    cashFind.mockResolvedValue({ id: "cx-1" });
    await markAccountPaid(fd({ id: "acc-2", method: "DINHEIRO" }));
    expect(accountCreate.mock.calls[0][1][1].payload).toMatchObject({ type: "EXPENSE", amountCents: -9870 });
    await markAccountPaid(fd({ id: "acc-2", method: "PIX" }));
    expect(accountCreate.mock.calls[1][1]).toHaveLength(1);
    cashFind.mockResolvedValue(null);
    await markAccountPaid(fd({ id: "acc-2", method: "DINHEIRO" }));
    expect(accountCreate.mock.calls[2][1]).toHaveLength(1);
  });

  // teste de uso de 2026-11-22: sangria de "300" somava 300 ao caixa
  it.each([["WITHDRAWAL", "300,00", -30000], ["EXPENSE", "35,50", -3550], ["SUPPLY", "-100", 10000], ["CORRECTION", "-600,00", -60000]])("movimento %s digitado %s grava %d", async (type, amount, cents) => {
    cashFind.mockResolvedValue({ id: "cx-1" });
    await cashMovement(fd({ type, amount, description: "x" }));
    expect(accountCreate.mock.calls[0][1][0].payload.amountCents).toBe(cents);
  });

  it("forma de pagamento fora da lista é recusada", async () => {
    for (const method of ["BITCOIN", "constructor", "FIADO"]) {
      const err = await markAccountPaid(fd({ id: "acc-1", method })).catch((e) => e);
      expect(userErrorMessage(err.digest)).toMatch(/Forma de pagamento/);
    }
    expect(accountCreate).not.toHaveBeenCalled();
  });

  it("OS mexida em outro PC no meio-tempo: a web avisa em português em vez de sobrescrever", async () => {
    orderFind.mockResolvedValue({ id: "wo-1", status: "IN_PROGRESS" });
    const { userError } = await import("@/packages/domain/src");
    accountCreate.mockRejectedValue(userError("Conflito: a OS saiu de IN_PROGRESS enquanto o evento era aplicado."));
    const err = await transitionOrder(fd({ id: "wo-1", to: "PAUSED" })).catch((e) => e);
    expect(userErrorMessage(err.digest)).toMatch(/em outro lugar/);
    expect(accountCreate.mock.calls[0][1][0]).toMatchObject({ eventType: "WorkOrderStatusChanged", payload: { from: "IN_PROGRESS", to: "PAUSED" } });
  });
});

// teste de uso de 2026-11-22: CPF inválido, CPF repetido e placa repetida eram aceitos; não havia edição
describe("cadastro com documento e placa conferidos", () => {
  const fd = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
  const msg = (e: { digest?: string }) => userErrorMessage(e.digest);

  it("CPF com dígito errado é recusado antes de gravar", async () => {
    const err = await createCustomer(fd({ name: "Teste", document: "123.456.789-00" })).catch((e) => e);
    expect(msg(err)).toMatch(/CPF inválido/);
    expect(accountCreate).not.toHaveBeenCalled();
  });

  it("documento já cadastrado (com outra máscara) é recusado com o nome de quem tem", async () => {
    customerFindMany.mockResolvedValue([{ name: "Carlos", document: "52998224725" }]);
    const err = await createCustomer(fd({ name: "Outro", document: "529.982.247-25" })).catch((e) => e);
    expect(msg(err)).toMatch(/já está cadastrado para Carlos/);
  });

  it("o endereço digitado vai no evento (antes era perdido)", async () => {
    customerFindMany.mockResolvedValue([]);
    await createCustomer(fd({ name: "Ana", address: "Rua A, 1" }));
    expect(accountCreate.mock.calls[0][1][0].payload).toMatchObject({ address: "Rua A, 1" });
  });

  beforeEach(() => customerFind.mockResolvedValue({ name: "Ana" }));

  it("placa repetida é recusada mesmo gravada com hífen; placa nova é gravada normalizada", async () => {
    vehicleFindMany.mockResolvedValue([{ plate: "AAF-0A10", brand: "Honda", model: "CG", customer: { name: "Ana" } }]);
    const err = await createVehicle(fd({ customerId: "c1", brand: "Honda", model: "Biz", plate: "aaf0a10" })).catch((e) => e);
    expect(msg(err)).toMatch(/AAF0A10 já está cadastrada/);
    vehicleFindMany.mockResolvedValue([]);
    await createVehicle(fd({ customerId: "c1", brand: "Honda", model: "Biz", plate: "aaf-0a10" }));
    expect(accountCreate.mock.calls[0][1][0].payload).toMatchObject({ plate: "AAF0A10" });
  });

  it("placa fora do padrão é recusada", async () => {
    const err = await createVehicle(fd({ customerId: "c1", brand: "Honda", model: "Biz", plate: "12345" })).catch((e) => e);
    expect(msg(err)).toMatch(/Placa inválida/);
  });

  it("editar cliente vira CustomerUpdated otimista sobre a versão atual", async () => {
    customerFind.mockResolvedValue({ id: "c1", syncVersion: 3 });
    customerFindMany.mockResolvedValue([]);
    await updateCustomer(fd({ id: "c1", name: "Ana Paula", phone: "1199" })).catch(() => undefined); // redirect mockado
    const [, [event]] = accountCreate.mock.calls[0];
    expect(event).toMatchObject({ eventType: "CustomerUpdated", entityId: "c1", payload: { baseVersion: 3, resultVersion: 4, patch: { name: "Ana Paula", phone: "1199", email: null } } });
  });

  it("documento antigo repetido não trava a edição de outro campo", async () => {
    customerFind.mockResolvedValue({ id: "c1", syncVersion: 1, name: "Ana", document: "529.982.247-25" });
    customerFindMany.mockResolvedValue([{ name: "Outra Ana", document: "52998224725" }]);
    await updateCustomer(fd({ id: "c1", name: "Ana", document: "52998224725", phone: "11" })).catch(() => undefined);
    expect(customerFindMany).not.toHaveBeenCalled();
    expect(accountCreate).toHaveBeenCalledTimes(1);
  });

  it("cliente anonimizado não pode ser editado", async () => {
    customerFind.mockResolvedValue({ id: "c1", syncVersion: 2, name: "Cliente anonimizado", document: null });
    const err = await updateCustomer(fd({ id: "c1", name: "Fulano", document: "529.982.247-25" })).catch((e) => e);
    expect(msg(err)).toMatch(/foram excluídos/);
    expect(accountCreate).not.toHaveBeenCalled();
  });

  it("placa antiga fora do padrão não impede atualizar o km", async () => {
    vehicleFind.mockResolvedValue({ id: "v1", syncVersion: 1, plate: "XYZ99" });
    await updateVehicle(fd({ id: "v1", brand: "Honda", model: "CG", plate: "XYZ99", currentKm: "12000" })).catch(() => undefined);
    expect(accountCreate.mock.calls[0][1][0]).toMatchObject({ eventType: "VehicleUpdated", payload: { patch: { currentKm: 12000, plate: "XYZ99" } } });
  });

  it("excluir cliente exige digitar EXCLUIR", async () => {
    const err = await anonymizeCustomer(fd({ id: "c1", confirm: "sim" })).catch((e) => e);
    expect(msg(err)).toMatch(/digite EXCLUIR/);
    customerFind.mockResolvedValue({ id: "c1" });
    await anonymizeCustomer(fd({ id: "c1", confirm: "excluir" }));
    expect(accountCreate.mock.calls[0][1][0]).toMatchObject({ eventType: "CustomerAnonymized", entityId: "c1" });
  });
});

// Conselho do PR #38/#40: cancelar OS que usou peça cancela a cobrança; LGPD na moto de cliente excluído
describe("cancelamento com peça usada e moto de cliente excluído", () => {
  const fd = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
  const papel = (r?: string) => { (globalThis as { __papel?: string }).__papel = r; };

  it("mecânico não cancela OS que já usou peça; sem consumo, pode", async () => {
    papel("MECHANIC");
    orderFind.mockResolvedValue({ id: "wo-1", status: "PAUSED" });
    accountCreate.mockResolvedValue(undefined);
    consumoCount.mockResolvedValue(1);
    const err = await transitionOrder(fd({ id: "wo-1", to: "CANCELED" })).catch((e) => e);
    expect(userErrorMessage(err.digest)).toMatch(/Só o dono ou o gerente/);
    expect(accountCreate).not.toHaveBeenCalled();
    consumoCount.mockResolvedValue(0);
    await transitionOrder(fd({ id: "wo-1", to: "CANCELED" }));
    expect(accountCreate).toHaveBeenCalledTimes(1);
    papel(undefined);
  });

  it("dono cancela mesmo com peça usada", async () => {
    orderFind.mockResolvedValue({ id: "wo-1", status: "PAUSED" });
    accountCreate.mockResolvedValue(undefined);
    consumoCount.mockResolvedValue(2);
    await transitionOrder(fd({ id: "wo-1", to: "CANCELED" }));
    expect(accountCreate).toHaveBeenCalledTimes(1);
  });

  it("moto de cliente com dados excluídos não pode ser editada", async () => {
    vehicleFind.mockResolvedValue({ id: "v1", syncVersion: 1, plate: null, customer: { name: "Cliente anonimizado" } });
    const err = await updateVehicle(fd({ id: "v1", brand: "Honda", model: "CG", plate: "ABC1D23" })).catch((e) => e);
    expect(userErrorMessage(err.digest)).toMatch(/foram excluídos/);
    expect(accountCreate).not.toHaveBeenCalled();
  });
});
