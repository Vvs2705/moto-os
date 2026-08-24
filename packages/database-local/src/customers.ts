import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, updateWithOutbox, type LocalWriteContext } from "./entity-write";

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

export type LocalCustomerPatch = Partial<Pick<LocalCustomerInput, "name" | "document" | "phone" | "whatsapp" | "email" | "address" | "city" | "notes" | "marketingConsent">>;

export async function updateLocalCustomer(
  db: LocalDbExecutor,
  input: { organizationId: string; customerId: string; baseVersion: number; patch: LocalCustomerPatch },
  ctx: LocalWriteContext,
) {
  const columns: Record<string, string | number | null> = {};
  const p = input.patch;
  if (p.name !== undefined) {
    if (!p.name?.trim()) throw new Error("Nome obrigatório.");
    columns.name = p.name.trim();
  }
  for (const key of ["document", "phone", "whatsapp", "email", "address", "city", "notes"] as const) {
    if (p[key] !== undefined) columns[key] = p[key] ?? null;
  }
  if (p.marketingConsent !== undefined) columns.marketing_consent = p.marketingConsent ? 1 : 0;
  if (Object.keys(columns).length === 0) throw new Error("Nenhum campo para atualizar.");
  return updateWithOutbox(
    db,
    { table: "customers", entityType: "Customer", eventType: "CustomerUpdated", organizationId: input.organizationId, id: input.customerId, baseVersion: input.baseVersion, columns, patch: p },
    ctx,
  );
}
