import { describe, expect, it } from "vitest";
import { SUPPORT_EMAIL, supportMailto } from "./support";

describe("suporte", () => {
  it("monta o mailto com o assunto codificado", () => {
    expect(supportMailto()).toBe(`mailto:${SUPPORT_EMAIL}`);
    expect(supportMailto("Erro no Moto-OS")).toBe(`mailto:${SUPPORT_EMAIL}?subject=Erro%20no%20Moto-OS`);
  });
});
