import type { LocalDbExecutor } from "./bootstrap";
import { buildOutboxEvent, insertWithOutbox, outboxInsert, runStatements, updateWithOutbox, type LocalWriteContext, type SqlStatement } from "./entity-write";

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

export const ANONYMIZED_CUSTOMER_NAME = "Cliente anonimizado";

/**
 * Mesmas colunas que o servidor zera em lib/lgpd.ts (anonimizarCliente): cliente, motos dele, nome de quem
 * assinou o checklist e fotos do cliente/motos (a linha sai da tela e da fila de upload). Idempotente.
 * Usado pela ação local e pelo pull (CustomerAnonymized vindo de outro computador).
 */
export function anonymizeCustomerStatements(organizationId: string, customerId: string, now: string, sync: { status: "PENDING" | "SYNCED"; syncedAt?: string }): SqlStatement[] {
  const syncSet = sync.status === "SYNCED" ? "sync_status = 'SYNCED', synced_at = ?" : "sync_status = 'PENDING'";
  const syncParams = sync.status === "SYNCED" ? [sync.syncedAt ?? now] : [];
  const vehicles = "SELECT id FROM vehicles WHERE organization_id = ? AND customer_id = ?";
  return [
    { sql: `UPDATE customers SET name = ?, document = NULL, phone = NULL, whatsapp = NULL, email = NULL, address = NULL, city = NULL, notes = NULL, marketing_consent = 0, version = version + 1, ${syncSet}, updated_at = ? WHERE id = ? AND organization_id = ?`,
      params: [ANONYMIZED_CUSTOMER_NAME, ...syncParams, now, customerId, organizationId] },
    { sql: `UPDATE vehicles SET plate = NULL, chassis = NULL, renavam = NULL, engine_number = NULL, notes = NULL, version = version + 1, ${syncSet}, updated_at = ? WHERE organization_id = ? AND customer_id = ?`,
      params: [...syncParams, now, organizationId, customerId] },
    { sql: "UPDATE checklist_entries SET signed_name = NULL WHERE organization_id = ? AND work_order_id IN (SELECT id FROM work_orders WHERE organization_id = ? AND customer_id = ?)",
      params: [organizationId, organizationId, customerId] },
    { sql: `UPDATE media SET original_name = 'removido', deleted_at = ?, updated_at = ? WHERE organization_id = ? AND deleted_at IS NULL AND ((entity_type = 'Customer' AND entity_id = ?) OR (entity_type = 'Vehicle' AND entity_id IN (${vehicles})))`,
      params: [now, now, organizationId, customerId, organizationId, customerId] },
  ];
}

/** Pedido de eliminação do titular (LGPD art. 18). Irreversível; o servidor confere a permissão "privacy". */
export async function anonymizeLocalCustomer(db: LocalDbExecutor, input: { organizationId: string; customerId: string }, ctx: LocalWriteContext) {
  const [row] = await db.select<{ id: string }>("SELECT id FROM customers WHERE id = ? AND organization_id = ? AND deleted_at IS NULL", [input.customerId, input.organizationId]);
  if (!row) throw new Error("Cliente não encontrado.");
  const now = ctx.now ?? new Date();
  const event = buildOutboxEvent(
    { organizationId: input.organizationId, entityType: "Customer", entityId: input.customerId, eventType: "CustomerAnonymized", operation: "UPDATE", payload: { id: input.customerId } },
    { ...ctx, now },
  );
  await runStatements(db, [...anonymizeCustomerStatements(input.organizationId, input.customerId, now.toISOString(), { status: "PENDING" }), outboxInsert(event)]);
  return { outboxEventId: event.id };
}
