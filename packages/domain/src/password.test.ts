import { describe, expect, it } from "vitest";
import { assertStrongPassword, isStrongPassword, passwordRejectionReason } from "./password";

describe("política de senha (mín. 6, maiúscula, minúscula, número, especial)", () => {
  it("aceita senha que cumpre tudo", () => {
    expect(isStrongPassword("Ab1!xy")).toBe(true); // exatamente 6
    expect(isStrongPassword("Caio@Motos2026")).toBe(true);
  });

  it("recusa cada regra faltante com o motivo certo, na ordem", () => {
    expect(passwordRejectionReason("Ab1!")).toMatch(/6 caracteres/);
    expect(passwordRejectionReason("abc1!x")).toMatch(/maiúscula/);
    expect(passwordRejectionReason("ABC1!X")).toMatch(/minúscula/);
    expect(passwordRejectionReason("Abcd!x")).toMatch(/número/);
    expect(passwordRejectionReason("Abcd1x")).toMatch(/especial/);
    expect(passwordRejectionReason("")).toMatch(/6 caracteres/);
  });

  it("assert lança com a mensagem da UI", () => {
    expect(() => assertStrongPassword("senha")).toThrow(/6 caracteres/);
    expect(() => assertStrongPassword("Ab1!xy")).not.toThrow();
  });
});
