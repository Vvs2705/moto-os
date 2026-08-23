import { createOutboxEvent } from "../../sync/src";
import type { LocalDbExecutor } from "./bootstrap";
import { runAtomically } from "./transaction";

export type LocalCustomerInput = {
  organizationId: string;
  name: string;
  document?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  notes?: string | null;
  marketingConsent?: boolean;
};

export type LocalWriteContext = { deviceId: string; now?: Date };

export type LocalCustomerRow = {
  id: string;
  organization_id: string;
  name: string;
  document: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  notes: string | null;
  marketing_consent: number;
  version: number;
  sync_status: string;
  created_at: string;
  updated_at: string;
};

export async function createLocalCustomer(db: LocalDbExecutor, input: LocalCustomerInput, ctx: LocalWriteContext) {
  const now = ctx.now ?? new Date();
  const customerId = globalThis.crypto.randomUUID();
  const payload = { ...input, id: customerId, marketingConsent: input.marketingConsent ?? false };
  const event = createOutboxEvent({
    organizationId: input.organizationId,
    deviceId: ctx.deviceId,
    eventType: "CustomerCreated",
    entityType: "Customer",
    entityId: customerId,
    operation: "CREATE",
    payload,
    now,
  });

  await runAtomically(
    db,
    [
      `INSERT INTO customers (id, organization_id, name, document, phone, whatsapp, email, address, city, notes, marketing_consent,
         version, sync_status, device_id, created_by_device_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?, ?, ?, ?)`,
      `INSERT INTO sync_outbox (id, organization_id, device_id, event_type, entity_type, entity_id, operation, payload, created_at, attempts, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PENDING')`,
    ],
    [
      customerId, input.organizationId, input.name, input.document ?? null, input.phone ?? null, input.whatsapp ?? null,
      input.email ?? null, input.address ?? null, input.city ?? null, input.notes ?? null, payload.marketingConsent ? 1 : 0,
      ctx.deviceId, ctx.deviceId, now.toISOString(), now.toISOString(),
      event.id, event.organizationId, event.deviceId, event.eventType, event.entityType, event.entityId, event.operation,
      JSON.stringify(event.payload), event.createdAt,
    ],
  );

  return { customerId, outboxEventId: event.id };
}

export function listLocalCustomers(db: LocalDbExecutor, organizationId: string) {
  return db.select<LocalCustomerRow>(
    "SELECT * FROM customers WHERE organization_id = ? AND deleted_at IS NULL ORDER BY name",
    [organizationId],
  );
}
