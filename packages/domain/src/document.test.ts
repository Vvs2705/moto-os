import { describe, expect, it } from "vitest";
import { isValidCnpj } from "./cupom";
import { documentError, normalizePlate, plateError } from "./document";

describe("documento do cliente", () => {
  it("aceita vazio, CPF e CNPJ válidos, com ou sem máscara", () => {
    expect(documentError("")).toBeNull();
    expect(documentError(null)).toBeNull();
    expect(documentError("529.982.247-25")).toBeNull();
    expect(documentError("52998224725")).toBeNull();
    expect(documentError("11.222.333/0001-81")).toBeNull();
  });
  it("recusa CPF/CNPJ com dígito errado, repetido ou de tamanho estranho", () => {
    expect(documentError("123.456.789-00")).toMatch(/CPF inválido/);
    expect(documentError("111.111.111-11")).toMatch(/CPF inválido/);
    expect(documentError("11.222.333/0001-82")).toMatch(/CNPJ inválido/);
    expect(documentError("12345")).toMatch(/CPF \(11 dígitos\)/);
    expect(isValidCnpj("00000000000000")).toBe(false);
  });
});

describe("placa", () => {
  it("normaliza e aceita formato antigo e Mercosul", () => {
    expect(normalizePlate("abc-1d23")).toBe("ABC1D23");
    expect(plateError("ABC-1234")).toBeNull();
    expect(plateError("abc1d23")).toBeNull();
    expect(plateError("")).toBeNull();
  });
  it("recusa formato fora do padrão", () => {
    expect(plateError("AB12345")).toMatch(/Placa inválida/);
    expect(plateError("ABCD123")).toMatch(/Placa inválida/);
  });
});
