import { describe, expect, it } from "vitest";
import { isValidSlug } from "@/packages/domain/src";
import { uniqueOrgSlug } from "./slug";

const takenSet = (...s: string[]) => async (slug: string) => s.includes(slug);

describe("uniqueOrgSlug", () => {
  it("gera slug do nome quando livre", async () => {
    expect(await uniqueOrgSlug("Oficina do João", takenSet())).toBe("oficina-do-joao");
  });
  it("acrescenta sufixo numérico até ficar único", async () => {
    expect(await uniqueOrgSlug("Caio Motos", takenSet("caio-motos", "caio-motos-2"))).toBe("caio-motos-3");
  });
  it("cai em 'oficina' para nome reservado, vazio ou só símbolos", async () => {
    expect(await uniqueOrgSlug("API", takenSet())).toBe("oficina");
    expect(await uniqueOrgSlug("", takenSet())).toBe("oficina");
    expect(await uniqueOrgSlug("!!!", takenSet("oficina"))).toBe("oficina-2");
  });
  it("mantém 40 chars e validade mesmo com sufixo", async () => {
    const longo = "Oficina " + "Muito ".repeat(10) + "Grande";
    const slug = await uniqueOrgSlug(longo, takenSet("oficina-muito-muito-muito-muito-muito-mu"));
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(isValidSlug(slug)).toBe(true);
    expect(slug.endsWith("-2")).toBe(true);
  });
});
