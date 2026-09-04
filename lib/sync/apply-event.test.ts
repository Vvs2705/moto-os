import { describe, expect, it } from "vitest";
import { supportedRemoteEventTypes } from "../../packages/database-local/src/apply-remote";
import { syncEventTypes } from "../../packages/sync/src";
import { filterPullChanges, supportedSyncEventTypes } from "./apply-event";

/**
 * Um evento sem handler não quebra o build sozinho: no PUSH ele sobe, o servidor recusa com "Tipo de
 * evento não suportado" e o dado fica preso no outbox do dispositivo (foi o que aconteceu com
 * WorkOrderNotesUpdated); no PULL ele vira linha em sync_conflicts e o dado NUNCA chega na outra
 * bancada — a anotação do mecânico não aparecia e o comprovante saía sem o nome do responsável.
 * Este teste transforma os dois esquecimentos em falha de CI.
 *
 * Antes isto varria os arquivos procurando `eventType: "..."` por regex — emitir com variável ou
 * aspas simples escapava da rede. Agora a rede é o próprio vocabulário (`syncEventTypes`), que o
 * TypeScript já obriga todo emissor a usar: não há como escapar, e não há regex para enganar.
 */
const semHandlerPorEnquanto: string[] = [
  // vocabulário reservado: nenhum dos dois é emitido hoje (nem pelo desktop, nem pelo servidor).
  // Ao passar a emitir, tire daqui e escreva os DOIS handlers.
  "QuoteRejected",
  "AuditEventCreated",
];

describe("cobertura de eventos de sincronização", () => {
  it.each([
    ["servidor (push)", supportedSyncEventTypes],
    ["banco local (pull)", supportedRemoteEventTypes],
  ])("todo evento do vocabulário tem handler no %s", (_lado, supported) => {
    const orphans = syncEventTypes.filter((e) => !supported.includes(e) && !semHandlerPorEnquanto.includes(e)).sort();
    expect(orphans).toEqual([]);
  });

  it("a lista de exceções não guarda evento que já tem handler", () => {
    const desnecessarias = semHandlerPorEnquanto.filter((e) => supportedSyncEventTypes.includes(e) || supportedRemoteEventTypes.includes(e));
    expect(desnecessarias).toEqual([]);
  });
});

/**
 * RBAC do PULL (achado ALTO de 2026-09-03): o pull devolvia CPF, e-mail, endereço e o caixa a qualquer token.
 * A função é pura (recebe as linhas lidas, devolve as entregáveis) para o teste não precisar de Postgres.
 */
describe("filtro do pull por papel", () => {
  const cliente = { eventType: "CustomerCreated", payload: { id: "c1", name: "Fulano", document: "52998224725", phone: "11999", whatsapp: "11999", email: "f@x.com", address: "Rua A, 1", city: "SP" } };
  const patch = { eventType: "CustomerUpdated", payload: { baseVersion: 1, patch: { name: "Novo", document: "123", email: "n@x.com", address: "Rua B", phone: "11888" } } };
  const dinheiro = [
    { eventType: "PaymentReceived", payload: { amountCents: 100 } },
    { eventType: "CashOpened", payload: {} },
    { eventType: "FinancialAccountCreated", payload: {} },
    { eventType: "PartSaleCreated", payload: {} },
  ];
  const operacional = [
    { eventType: "WorkOrderCreated", payload: {} },
    { eventType: "VehicleCreated", payload: {} },
    { eventType: "ProductCreated", payload: { costCents: 1 } },
    { eventType: "QuoteApproved", payload: {} },
    { eventType: "StockMovementCreated", payload: { type: "ADJUSTMENT" } },
  ];

  it("mecânico: cliente sem documento/e-mail/endereço, mas com nome e telefone; nada de dinheiro", () => {
    const out = filterPullChanges("MECHANIC", [cliente, patch, ...dinheiro, ...operacional]);
    expect(out.map((c) => c.eventType)).toEqual(["CustomerCreated", "CustomerUpdated", ...operacional.map((c) => c.eventType)]);

    const c = out[0].payload as Record<string, unknown>;
    expect(c).toMatchObject({ name: "Fulano", phone: "11999", whatsapp: "11999", city: "SP" });
    expect(c).not.toHaveProperty("document");
    expect(c).not.toHaveProperty("email");
    expect(c).not.toHaveProperty("address");

    const p = (out[1].payload as { patch: Record<string, unknown> }).patch;
    expect(p).toEqual({ name: "Novo", phone: "11888" });
    // a entrada não foi mutada (o payload é a linha do banco)
    expect(cliente.payload.document).toBe("52998224725");
    expect(patch.payload.patch.document).toBe("123");
  });

  it("dono recebe tudo intacto; atendente vê o cliente inteiro mas não o caixa; financeiro vê o dinheiro", () => {
    const tudo = [cliente, patch, ...dinheiro, ...operacional];
    expect(filterPullChanges("OWNER", tudo)).toEqual(tudo);

    const atendente = filterPullChanges("ATTENDANT", tudo);
    expect(atendente[0].payload).toEqual(cliente.payload);
    expect(atendente.map((c) => c.eventType)).not.toContain("CashOpened");
    expect(atendente.map((c) => c.eventType)).not.toContain("PaymentReceived");

    const financeiro = filterPullChanges("FINANCE", tudo).map((c) => c.eventType);
    expect(financeiro).toEqual(expect.arrayContaining(["PaymentReceived", "CashOpened", "FinancialAccountCreated", "PartSaleCreated"]));
  });
});
