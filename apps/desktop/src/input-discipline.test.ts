import { describe, expect, it } from "vitest";
import { cleanText, decimalInput, moneyMask, onlyDigits, parseCents, plateInput } from "./ui";

// Disciplina de preenchimento — o que segura o QA: valor só número, texto sem símbolo especial.
describe("sanitizadores de input", () => {
  it("onlyDigits mantém só dígitos e respeita o limite", () => {
    expect(onlyDigits("12.345 km")).toBe("12345");
    expect(onlyDigits("(11) 9 8888-7777", 11)).toBe("11988887777");
    expect(onlyDigits("abc")).toBe("");
  });

  it("plateInput normaliza placa BR (maiúscula, alfanumérica, 7)", () => {
    expect(plateInput("abc1d23")).toBe("ABC1D23");
    expect(plateInput("abc-1d23!!")).toBe("ABC1D23");
    expect(plateInput("ABC1D2345")).toBe("ABC1D23");
  });

  it("decimalInput aceita dígitos e uma vírgula só", () => {
    expect(decimalInput("R$ 1.234,56")).toBe("1234,56");
    expect(decimalInput("12,3,4")).toBe("12,34");
    expect(decimalInput("abc99")).toBe("99");
  });

  it("cleanText remove símbolo especial mas preserva acento, número e hífen", () => {
    expect(cleanText("CG 160")).toBe("CG 160");
    expect(cleanText("São Paulo")).toBe("São Paulo");
    expect(cleanText("Fulano<script>@#$%")).toBe("Fulanoscript");
  });

  // Dinheiro é caminho de valor — a máscara e o parse têm de casar (o operador digita, o banco recebe cents).
  it("moneyMask auto-ajusta pelos decimais e parseCents lê de volta", () => {
    expect(moneyMask("1")).toBe("0,01");
    expect(moneyMask("12345")).toBe("123,45");
    expect(moneyMask("R$ abc 1.000,00 x")).toBe("1.000,00");
    expect(moneyMask("")).toBe("");
    expect(parseCents(moneyMask("12345"))).toBe(12345);
    expect(parseCents(moneyMask("100000"))).toBe(100000);
  });
});
