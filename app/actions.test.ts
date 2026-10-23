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
  requireSession: async () => ({ userId: "owner", organizationId: "org1", role: "OWNER", name: "Dona" }),
  assertPermission: () => {},
}));

const userFindUnique = vi.fn(), userCreate = vi.fn(), membershipUpsert = vi.fn(), accountCreate = vi.fn();
vi.mock("@/lib/db", () => ({ db: {
  financialAccount: { create: (...a: unknown[]) => accountCreate(...a) },
  user: { findUnique: (...a: unknown[]) => userFindUnique(...a), create: (...a: unknown[]) => userCreate(...a) },
  organizationUser: { upsert: (...a: unknown[]) => membershipUpsert(...a) },
} }));

const { createOrganizationUser, createFinancialAccount } = await import("./actions");
const { userErrorMessage } = await import("@/packages/domain/src");

const form = (over: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ name: "João", email: "joao@outra.com.br", password: "Senha@123", role: "MECHANIC", ...over })) fd.set(k, v);
  return fd;
};

beforeEach(() => { for (const m of [userFindUnique, userCreate, membershipUpsert, accountCreate]) m.mockReset(); });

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
    accountCreate.mockResolvedValue({ id: "c1" });
    await createFinancialAccount(conta(digitado));
    expect(accountCreate.mock.calls[0][0].data.amount).toBe(esperado);
  });

  it("valor que não é número é recusado com mensagem que chega à tela em produção", async () => {
    const err = await createFinancialAccount(conta("12,34,5")).catch((e) => e);
    expect(userErrorMessage(err.digest)).toMatch(/Valor inválido/);
    expect(accountCreate).not.toHaveBeenCalled();
  });
});
