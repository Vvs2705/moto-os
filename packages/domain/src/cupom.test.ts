import { describe, expect, it } from "vitest";
import { CUPOM_VOLTA, isValidCnpj, lembreteDevido, normalizarDocumento, planoDoValorComCupom, tipoDocumento, valorComCupomCents } from "./cupom";
import { PLANS } from "./plans";

const DAY = 86_400_000;
const fim = new Date("2026-10-01T12:00:00Z");
const dia = (n: number) => new Date(fim.getTime() + n * DAY);

describe("cupom de volta", () => {
  it("30% só na primeira mensalidade, arredondado ao centavo", () => {
    expect(CUPOM_VOLTA.percentual).toBe(30);
    expect(valorComCupomCents("ESSENCIAL")).toBe(6650);
    expect(valorComCupomCents("OFICINA")).toBe(10430);
  });

  it("valor com cupom identifica o plano e nunca colide com preço cheio", () => {
    expect(planoDoValorComCupom(6650)).toBe("ESSENCIAL");
    expect(planoDoValorComCupom(10430)).toBe("OFICINA");
    expect(planoDoValorComCupom(PLANS.OFICINA.monthlyCents)).toBeNull();
    expect(planoDoValorComCupom(valorComCupomCents("REDE"))).toBeNull(); // Rede fecha com o comercial
  });
});

describe("CPF e CNPJ", () => {
  it("normaliza pontuação e caixa", () => {
    expect(normalizarDocumento("12.abc.345/01de-35")).toBe("12ABC34501DE35");
    expect(normalizarDocumento("529.982.247-25")).toBe("52998224725");
  });

  it("CNPJ numérico e alfanumérico (exemplo oficial da Receita)", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(isValidCnpj("12.ABC.345/01DE-36")).toBe(false);
    expect(isValidCnpj("11.111.111/1111-11")).toBe(false);
    expect(isValidCnpj("12ABC34501DEAB")).toBe(false); // verificadores são sempre dígitos
  });

  it("tipo do documento só para documento válido", () => {
    expect(tipoDocumento("529.982.247-25")).toBe("CPF");
    expect(tipoDocumento("11222333000181")).toBe("CNPJ");
    expect(tipoDocumento("123")).toBeNull();
    expect(tipoDocumento("529.982.247-26")).toBeNull();
  });
});

describe("lembretes do teste grátis", () => {
  const nada = new Set<string>();
  it("cada janela manda o seu e-mail uma vez", () => {
    expect(lembreteDevido(fim, dia(-3), nada)).toBeNull();
    expect(lembreteDevido(fim, dia(-2), nada)).toBe("TESTE_ACABANDO");
    expect(lembreteDevido(fim, dia(3), nada)).toBe("TESTE_VENCIDO_CUPOM");
    expect(lembreteDevido(fim, dia(83), nada)).toBe("EXCLUSAO_7_DIAS");
    expect(lembreteDevido(fim, dia(89), nada)).toBe("EXCLUSAO_VESPERA");
    expect(lembreteDevido(fim, dia(90), nada)).toBeNull();
  });

  it("já enviado não repete, e cron atrasado não acumula avisos velhos", () => {
    expect(lembreteDevido(fim, dia(10), new Set(["TESTE_VENCIDO_CUPOM"]))).toBeNull();
    expect(lembreteDevido(fim, dia(85), nada)).toBe("EXCLUSAO_7_DIAS");
  });
});
