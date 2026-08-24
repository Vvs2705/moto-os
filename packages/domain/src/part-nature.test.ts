import { describe, expect, it } from "vitest";
import { assertPartNatureAuthorization, partsRequiringAuthorization, requiresPartAuthorization } from "./part-nature";

describe("part nature (CDC art. 21/70)", () => {
  it("só peça nova original dispensa autorização", () => {
    expect(requiresPartAuthorization("NOVA_ORIGINAL")).toBe(false);
    expect(requiresPartAuthorization("NOVA_EQUIVALENTE")).toBe(true);
    expect(requiresPartAuthorization("RECONDICIONADA")).toBe(true);
    expect(requiresPartAuthorization("USADA")).toBe(true);
    // legado sem natureza: não afirmamos nada retroativamente
    expect(requiresPartAuthorization(null)).toBe(false);
  });

  it("ignora serviço e insumo — natureza é só de peça de reposição", () => {
    const items = [
      { type: "SERVICE", nature: null },
      { type: "SUPPLY", nature: "USADA" as const },
      { type: "PART", nature: "RECONDICIONADA" as const },
    ];
    expect(partsRequiringAuthorization(items)).toHaveLength(1);
    expect(partsRequiringAuthorization(items)[0].type).toBe("PART");
  });

  it("peça só original passa sem autorização", () => {
    expect(() =>
      assertPartNatureAuthorization([{ type: "PART", nature: "NOVA_ORIGINAL" }], null),
    ).not.toThrow();
  });

  it("peça recondicionada sem autorização é bloqueada; com texto passa", () => {
    const items = [{ type: "PART", nature: "RECONDICIONADA" as const }];
    expect(() => assertPartNatureAuthorization(items, "")).toThrow(/autoriza/i);
    expect(() => assertPartNatureAuthorization(items, "ok")).toThrow(/autoriza/i); // curto demais
    expect(() =>
      assertPartNatureAuthorization(items, "Cliente autorizou peça recondicionada por telefone"),
    ).not.toThrow();
  });
});
