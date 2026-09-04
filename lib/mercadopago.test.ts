import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { planoDoValor, validarAssinaturaWebhook } from "./mercadopago";

const secret = "segredo-de-teste";
const agoraMs = 1_757_000_000_000; // 2025-09-04T14:13:20Z
const assinar = (dataId: string, requestId: string, ts: string) =>
  `ts=${ts},v1=${createHmac("sha256", secret).update(`id:${dataId};request-id:${requestId};ts:${ts};`).digest("hex")}`;

describe("validarAssinaturaWebhook (HMAC do Mercado Pago)", () => {
  const base = { xRequestId: "req-1", dataId: "123456", secret, maxIdadeSegundos: 300, agoraMs };
  const tsOk = String(Math.floor(agoraMs / 1000) - 10);

  it("aceita assinatura correta dentro da janela", () => {
    expect(validarAssinaturaWebhook({ ...base, xSignature: assinar("123456", "req-1", tsOk) })).toBe(true);
  });

  it("aceita ts em milissegundos", () => {
    const tsMs = String(agoraMs - 5_000);
    expect(validarAssinaturaWebhook({ ...base, xSignature: assinar("123456", "req-1", tsMs) })).toBe(true);
  });

  it("recusa HMAC errado, request-id trocado e id trocado", () => {
    expect(validarAssinaturaWebhook({ ...base, xSignature: `ts=${tsOk},v1=${"0".repeat(64)}` })).toBe(false);
    expect(validarAssinaturaWebhook({ ...base, xSignature: assinar("123456", "outro-req", tsOk) })).toBe(false);
    expect(validarAssinaturaWebhook({ ...base, xSignature: assinar("999", "req-1", tsOk) })).toBe(false);
  });

  it("recusa janela expirada (replay)", () => {
    const velho = String(Math.floor(agoraMs / 1000) - 3600);
    expect(validarAssinaturaWebhook({ ...base, xSignature: assinar("123456", "req-1", velho) })).toBe(false);
  });

  it("recusa sem segredo configurado (nunca permissivo) e sem header", () => {
    expect(validarAssinaturaWebhook({ ...base, secret: "", xSignature: assinar("123456", "req-1", tsOk) })).toBe(false);
    expect(validarAssinaturaWebhook({ ...base, secret: undefined, xSignature: assinar("123456", "req-1", tsOk) })).toBe(false);
    expect(validarAssinaturaWebhook({ ...base, xSignature: null })).toBe(false);
    expect(validarAssinaturaWebhook({ ...base, xSignature: "lixo" })).toBe(false);
  });

  it("data.id alfanumérico entra em minúsculas no manifesto", () => {
    expect(validarAssinaturaWebhook({ ...base, dataId: "ABC123", xSignature: assinar("abc123", "req-1", tsOk) })).toBe(true);
  });
});

describe("planoDoValor", () => {
  it("reconhece plano e ciclo pelo valor pago", () => {
    expect(planoDoValor(9500)).toEqual({ plan: "ESSENCIAL", billingCycle: "MENSAL" });
    expect(planoDoValor(149000)).toEqual({ plan: "OFICINA", billingCycle: "ANUAL" });
    expect(planoDoValor(1)).toBeNull();
  });
});
