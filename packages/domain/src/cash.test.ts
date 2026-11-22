import { describe, expect, it } from "vitest";
import { signedCashAmountCents } from "./cash";

describe("signedCashAmountCents", () => {
  it("sangria e despesa sempre saem do caixa, com ou sem sinal digitado", () => {
    expect(signedCashAmountCents("WITHDRAWAL", 30000)).toBe(-30000);
    expect(signedCashAmountCents("WITHDRAWAL", -30000)).toBe(-30000);
    expect(signedCashAmountCents("EXPENSE", 3550)).toBe(-3550);
  });
  it("venda, recebimento e suprimento sempre entram", () => {
    expect(signedCashAmountCents("SALE", -31000)).toBe(31000);
    expect(signedCashAmountCents("RECEIPT", 11490)).toBe(11490);
    expect(signedCashAmountCents("SUPPLY", -10000)).toBe(10000);
  });
  it("correção mantém o sentido que o operador digitou", () => {
    expect(signedCashAmountCents("CORRECTION", -60000)).toBe(-60000);
    expect(signedCashAmountCents("CORRECTION", 500)).toBe(500);
  });
});
