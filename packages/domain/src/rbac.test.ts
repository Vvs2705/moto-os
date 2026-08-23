import { describe, expect, it } from "vitest";
import { hasPermission } from "./rbac";

describe("rbac permissions", () => {
  it("allows owner to access every permission", () => {
    expect(hasPermission("OWNER", "audit")).toBe(true);
    expect(hasPermission("OWNER", "cash")).toBe(true);
  });

  it("allows mechanic to access orders", () => {
    expect(hasPermission("MECHANIC", "orders")).toBe(true);
  });

  it("blocks mechanic from finance", () => {
    expect(hasPermission("MECHANIC", "finance")).toBe(false);
  });
});
