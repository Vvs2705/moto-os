import { describe, expect, it } from "vitest";
import { paymentMethodLabel, statusLabel } from "./labels";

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
