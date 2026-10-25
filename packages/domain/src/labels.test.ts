import { describe, expect, it } from "vitest";
import { auditActionLabel, entityLabel, mediaCategoryLabel, paymentMethodLabel, statusLabel, syncEventTypeLabels } from "./labels";
import { syncEventTypes } from "../../sync/src/events";

describe("rótulos em português", () => {
  it("nunca devolve o enum cru para status conhecido", () => {
    expect(statusLabel("IN_PROGRESS")).toBe("Em serviço");
    expect(statusLabel("WAITING_PARTS")).toBe("Aguardando peça");
    expect(statusLabel("DELIVERED")).toBe("Entregue");
  });

  it("desambigua gênero de orçamento vs OS", () => {
    expect(statusLabel("APPROVED")).toBe("Aprovada"); // OS
    expect(statusLabel("APPROVED", "quote")).toBe("Aprovado"); // orçamento
  });

  it("método de pagamento em português", () => {
    expect(paymentMethodLabel("CARTAO_CREDITO")).toBe("Cartão de crédito");
    expect(paymentMethodLabel("DINHEIRO")).toBe("Dinheiro");
  });

  it("valor desconhecido cai para o próprio texto (nunca quebra)", () => {
    expect(statusLabel("QUALQUER_COISA")).toBe("QUALQUER_COISA");
  });
});

describe("rótulos de auditoria e sincronização", () => {
  it("todo evento do sync tem rótulo em português", () => {
    expect(syncEventTypes.filter((t) => !syncEventTypeLabels[t])).toEqual([]);
  });

  it("ação e entidade da auditoria em português, com fallback legível", () => {
    expect(auditActionLabel("customer.create")).toBe("Cliente cadastrado");
    expect(auditActionLabel("portal.consulta")).toBe("Consulta no portal do cliente");
    expect(auditActionLabel("algo.novo_x")).toBe("Algo novo x");
    // escrita pelo sync (desktop ou web) usa o rótulo do evento
    expect(auditActionLabel("sync.CustomerCreated")).toBe("Cliente cadastrado");
    expect(auditActionLabel("sync.EventoFuturo")).toBe("Sync EventoFuturo");
    expect(entityLabel("WorkOrder")).toBe("OS");
    expect(mediaCategoryLabel("DIAGNOSTICO")).toBe("Diagnóstico");
  });
});
