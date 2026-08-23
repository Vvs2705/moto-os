import { describe, expect, it } from "vitest";
import { createOutboxEvent, makeIdempotencyKey } from "./outbox";

describe("outbox events", () => {
  it("creates a pending outbox event with sync metadata", () => {
    const event = createOutboxEvent({
      organizationId: "org-1",
      deviceId: "device-1",
      eventType: "CustomerCreated",
      entityType: "Customer",
      entityId: "customer-1",
      operation: "CREATE",
      payload: { name: "Cliente Teste" },
    });

    expect(event.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(event.organizationId).toBe("org-1");
    expect(event.deviceId).toBe("device-1");
    expect(event.eventType).toBe("CustomerCreated");
    expect(event.entityType).toBe("Customer");
    expect(event.entityId).toBe("customer-1");
    expect(event.operation).toBe("CREATE");
    expect(event.payload).toEqual({ name: "Cliente Teste" });
    expect(event.attempts).toBe(0);
    expect(event.status).toBe("PENDING");
    expect(event.lastError).toBeNull();
    expect(event.syncedAt).toBeNull();
    expect(event.idempotencyKey).toBe(`device-1:${event.id}`);
    expect(new Date(event.createdAt).toString()).not.toBe("Invalid Date");
  });

  it("creates deterministic idempotency keys from device and event IDs", () => {
    expect(makeIdempotencyKey("device-1", "event-1")).toBe("device-1:event-1");
  });
});
