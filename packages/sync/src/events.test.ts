import { describe, expect, it } from "vitest";
import { syncEventTypes } from "./events";

describe("sync event catalog", () => {
  it("includes critical P0 immutable events", () => {
    expect(syncEventTypes).toContain("StockMovementCreated");
    expect(syncEventTypes).toContain("PaymentReceived");
    expect(syncEventTypes).toContain("CashClosed");
    expect(syncEventTypes).toContain("AuditEventCreated");
    expect(syncEventTypes).toContain("FileQueued");
  });
});
