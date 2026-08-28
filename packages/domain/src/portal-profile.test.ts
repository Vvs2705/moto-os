import { describe, expect, it } from "vitest";
import { isValidSlug, slugify, slugRejectionReason, socialUrl } from "./portal-profile";

describe("perfil público / slug do portal", () => {
  it("slugify tira acento, espaço e maiúscula", () => {
    expect(slugify("Oficina do Caio")).toBe("oficina-do-caio");
    expect(slugify("Motos & Cia")).toBe("motos-cia");
    expect(slugify("São João Motopeças")).toBe("sao-joao-motopecas");
    expect(slugify("  --Extremos-- ")).toBe("extremos");
  });

  it("slug válido não colide com rota nem aceita lixo", () => {
    expect(isValidSlug("oficina-do-caio")).toBe(true);
    expect(isValidSlug("login")).toBe(false); // reservado
    expect(isValidSlug("api")).toBe(false); // reservado
    expect(isValidSlug("Oficina")).toBe(false); // maiúscula
    expect(isValidSlug("a")).toBe(false); // curto
    expect(isValidSlug("-abc")).toBe(false); // começa com hífen
  });

  it("dá o motivo da recusa para a UI", () => {
    expect(slugRejectionReason("oficina-caio")).toBeNull();
    expect(slugRejectionReason("portal")).toMatch(/reservado/i);
    expect(slugRejectionReason("com espaço")).toMatch(/hífen|min/i);
  });

  it("monta URL de rede social a partir de @handle ou URL pronta", () => {
    expect(socialUrl("instagram", "@oficinacaio")).toBe("https://instagram.com/oficinacaio");
    expect(socialUrl("facebook", "oficinacaio")).toBe("https://facebook.com/oficinacaio");
    expect(socialUrl("instagram", "https://instagram.com/x")).toBe("https://instagram.com/x");
    expect(socialUrl("instagram", "")).toBeNull();
  });
});
