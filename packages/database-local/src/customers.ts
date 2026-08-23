import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, type LocalWriteContext } from "./entity-write";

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
  const marketingConsent = input.marketingConsent ?? false;
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "customers",
      entityType: "Customer",
      eventType: "CustomerCreated",
      organizationId: input.organizationId,
      row: {
        name: input.name,
        document: input.document ?? null,
        phone: input.phone ?? null,
        whatsapp: input.whatsapp ?? null,
        email: input.email ?? null,
        address: input.address ?? null,
        city: input.city ?? null,
        notes: input.notes ?? null,
        marketing_consent: marketingConsent ? 1 : 0,
      },
      payload: { ...input, marketingConsent },
    },
    ctx,
  );
  return { customerId: id, outboxEventId };
}

export function listLocalCustomers(db: LocalDbExecutor, organizationId: string) {
  return db.select<LocalCustomerRow>(
    "SELECT * FROM customers WHERE organization_id = ? AND deleted_at IS NULL ORDER BY name",
    [organizationId],
  );
}
