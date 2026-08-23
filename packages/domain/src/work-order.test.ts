import { describe, expect, it } from "vitest";
import { assertWorkOrderTransition, canTransitionWorkOrder } from "./work-order";

describe("work order transitions", () => {
  it("allows a valid operational transition", () => {
    expect(canTransitionWorkOrder("OPEN", "DIAGNOSIS")).toBe(true);
  });

  it("blocks an invalid transition", () => {
    expect(canTransitionWorkOrder("OPEN", "DELIVERED")).toBe(false);
  });

  it("throws a clear error for invalid transitions", () => {
    expect(() => assertWorkOrderTransition("READY", "IN_PROGRESS")).toThrow(
      "Invalid work order transition: READY -> IN_PROGRESS",
    );
  });
});
