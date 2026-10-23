import { describe, expect, it } from "vitest";
import { parseBRNumber } from "./number";

describe("parseBRNumber (valor digitado em pt-BR)", () => {
  it("lê milhar com ponto e decimal com vírgula", () => {
    expect(parseBRNumber("1.234,56")).toBe(1234.56);
    expect(parseBRNumber("1.500")).toBe(1500); // antes virava 1,5
    expect(parseBRNumber("12.500")).toBe(12500); // KM
    expect(parseBRNumber("1.000.000,00")).toBe(1000000);
    expect(parseBRNumber("R$ 1.500,00")).toBe(1500);
  });

  it("lê inteiro, decimal com vírgula e ponto decimal do teclado numérico", () => {
    expect(parseBRNumber("150")).toBe(150);
    expect(parseBRNumber("150,5")).toBe(150.5);
    expect(parseBRNumber("1.5")).toBe(1.5);
    expect(parseBRNumber("0,25")).toBe(0.25);
    expect(parseBRNumber("-50,00")).toBe(-50);
  });

  it("recusa o que não é número (NaN, quem chama decide o erro)", () => {
    for (const v of ["", "  ", null, undefined, "abc", "1,2,3", "12.34,5", "1.23.4", "1e5", "--1"]) expect(parseBRNumber(v)).toBeNaN();
  });
});
