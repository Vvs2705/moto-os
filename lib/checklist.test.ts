import { describe, expect, it } from "vitest";
import { checklistKeys } from "./checklist";

describe("checklist de entrada", () => {
  it("chaves sem acento e sem espaço: são nomes de campo e as mesmas chaves que o PC grava", () => {
    for (const key of checklistKeys) expect(key).toMatch(/^[a-z]+$/);
    expect(checklistKeys).toContain("combustivel");
    expect(checklistKeys).toHaveLength(16);
  });
});
