import { describe, expect, it } from "vitest";
import { UserError, userError, userErrorMessage } from "./user-error";

describe("UserError (mensagem de negócio que sobrevive ao build de produção do Next)", () => {
  it("leva a mensagem no digest e a tela recupera", () => {
    const e = userError("Estoque insuficiente.");
    expect(e).toBeInstanceOf(UserError);
    expect(e.message).toBe("Estoque insuficiente.");
    expect(userErrorMessage(e.digest)).toBe("Estoque insuficiente.");
  });

  it("aguenta acento, símbolos e o sufixo de código que o Next anexa com @", () => {
    const e = userError("Transição inválida: Aberta → Entregue (50% @ teste)");
    expect(userErrorMessage(e.digest)).toBe("Transição inválida: Aberta → Entregue (50% @ teste)");
    expect(userErrorMessage(`${e.digest}@E123`)).toBe("Transição inválida: Aberta → Entregue (50% @ teste)");
  });

  it("erro inesperado (digest numérico do Next) não vira texto na tela", () => {
    expect(userErrorMessage("1234567890")).toBeNull();
    expect(userErrorMessage(undefined)).toBeNull();
    expect(userErrorMessage("MOTOOS_USER:%E0%A4%A")).toBeNull();
  });
});
