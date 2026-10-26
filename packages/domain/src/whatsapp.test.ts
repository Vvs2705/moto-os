import { describe, expect, it } from "vitest";
import { whatsappLink, whatsappMessageFor, whatsappNumber, whatsappShareLink } from "./whatsapp";

describe("whatsappNumber", () => {
  it("aceita celular e fixo com DDD e coloca o 55", () => {
    expect(whatsappNumber("(11) 98765-4321")).toBe("5511987654321");
    expect(whatsappNumber("11 3456 7890")).toBe("551134567890");
    expect(whatsappNumber("011987654321")).toBe("5511987654321"); // zero à esquerda
  });
  it("mantém número já com DDI e recusa lixo", () => {
    expect(whatsappNumber("+55 11 98765-4321")).toBe("5511987654321");
    expect(whatsappNumber("98765-4321")).toBeNull(); // sem DDD
    expect(whatsappNumber("")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });
});

describe("whatsappLink", () => {
  it("monta o wa.me com texto codificado", () => {
    const link = whatsappLink("11987654321", "Olá, João! Sua moto está pronta.");
    expect(link).toBe("https://wa.me/5511987654321?text=Ol%C3%A1%2C%20Jo%C3%A3o!%20Sua%20moto%20est%C3%A1%20pronta.");
  });
  it("null sem telefone válido", () => {
    expect(whatsappLink(null, "x")).toBeNull();
  });
  it("sem telefone, o link de compartilhar abre o WhatsApp só com o texto", () => {
    expect(whatsappShareLink("Olá!")).toBe("https://wa.me/?text=Ol%C3%A1!");
  });
});

describe("whatsappMessageFor", () => {
  const vars = { customerName: "João da Silva", shopName: "Caio Motos", orderNumber: "OS-0012", vehicle: "Honda CG 160 · ABC1D23", portalUrl: "https://moto-os-mmi7aeuqoa-rj.a.run.app/caio-motos" };
  it("READY avisa que pode retirar, com primeiro nome, moto e portal", () => {
    const m = whatsappMessageFor("READY", vars)!;
    expect(m).toContain("Olá, João!");
    expect(m).toContain("Caio Motos");
    expect(m).toContain("(Honda CG 160 · ABC1D23)");
    expect(m).toContain("pronta");
    expect(m).toContain("OS-0012");
    expect(m).toContain("https://moto-os-mmi7aeuqoa-rj.a.run.app/caio-motos");
  });
  it("sem moto e sem portal não deixa buraco no texto", () => {
    const m = whatsappMessageFor("WAITING_APPROVAL", { ...vars, vehicle: null, portalUrl: null })!;
    expect(m).not.toContain("()");
    expect(m).not.toContain("portal");
  });
  it("status sem recado padrão devolve null", () => {
    expect(whatsappMessageFor("IN_PROGRESS", vars)).toBeNull();
    expect(whatsappMessageFor("OPEN", vars)).toBeNull();
  });
});
