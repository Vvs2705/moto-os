import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { childItemId, partSaleItemId, quoteItemId, sha1, workOrderItemId } from "./ids";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

describe("ids dos itens-filho", () => {
  it("sha1 confere com o do Node (vetores e tamanhos na borda do bloco)", () => {
    expect(hex(sha1(new TextEncoder().encode("abc")))).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const data = new Uint8Array(size).map((_, i) => (i * 31 + 7) & 0xff);
      expect(hex(sha1(data))).toBe(createHash("sha1").update(data).digest("hex"));
    }
  });

  it("UUID v5 válido, determinístico e distinto por pai e por chave", () => {
    const parent = "0b6f7c9e-1d2a-4c3b-8e4f-5a6b7c8d9e0f";
    const id = childItemId(parent, "1:0");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(childItemId(parent, "1:0")).toBe(id);
    expect(quoteItemId(parent, 1, 0)).toBe(id);
    expect(quoteItemId(parent, 1, 1)).not.toBe(id);
    expect(quoteItemId(parent, 2, 0)).not.toBe(id);
    expect(partSaleItemId(parent, 0)).not.toBe(quoteItemId(parent, 1, 0));
    expect(workOrderItemId("a1b2c3d4-0000-4000-8000-000000000000", id)).not.toBe(workOrderItemId("a1b2c3d4-0000-4000-8000-000000000001", id));
  });
});
