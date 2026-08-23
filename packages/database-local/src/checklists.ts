import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, type LocalWriteContext } from "./entity-write";

export type LocalChecklistInput = {
  organizationId: string;
  workOrderId: string;
  userId: string;
  payload: Record<string, unknown>;
  templateName?: string;
  signedName?: string | null;
};

export async function createLocalChecklistEntry(db: LocalDbExecutor, input: LocalChecklistInput, ctx: LocalWriteContext) {
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "checklist_entries",
      entityType: "ChecklistEntry",
      eventType: "ChecklistCompleted",
      organizationId: input.organizationId,
      kind: "event",
      row: {
        work_order_id: input.workOrderId,
        user_id: input.userId,
        template_name: input.templateName ?? "Entrada padrão",
        payload: JSON.stringify(input.payload),
        signed_name: input.signedName ?? null,
      },
      payload: { ...input },
    },
    ctx,
  );
  return { checklistEntryId: id, outboxEventId };
}

export function listLocalChecklistEntries(db: LocalDbExecutor, organizationId: string, workOrderId: string) {
  return db.select<{ id: string; template_name: string; payload: string; signed_name: string | null; created_at: string }>(
    "SELECT id, template_name, payload, signed_name, created_at FROM checklist_entries WHERE organization_id = ? AND work_order_id = ? ORDER BY created_at",
    [organizationId, workOrderId],
  );
}
