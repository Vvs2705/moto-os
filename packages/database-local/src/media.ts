import type { LocalDbExecutor } from "./bootstrap";
import { insertWithOutbox, type LocalWriteContext } from "./entity-write";

export type LocalMediaInput = {
  organizationId: string;
  entityType: string;
  entityId: string;
  category: string;
  /** Path inside the app data dir (the desktop copies the file there before registering). */
  localPath: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
  userId: string;
  visibleToCustomer?: boolean;
};

export type LocalMediaRow = {
  id: string;
  organization_id: string;
  entity_type: string;
  entity_id: string;
  category: string;
  local_path: string;
  remote_url: string | null;
  mime_type: string;
  original_name: string;
  size_bytes: number;
  visible_to_customer: number;
  uploaded_by_user_id: string;
  upload_status: "PENDING" | "UPLOADED" | "ERROR";
  created_at: string;
};

// Flow: file saved locally -> metadata row + FileQueued outbox event -> upload later -> markLocalMediaUploaded.
export async function registerLocalMedia(db: LocalDbExecutor, input: LocalMediaInput, ctx: LocalWriteContext) {
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 0) throw new Error("Tamanho de arquivo inválido.");
  const { id, outboxEventId } = await insertWithOutbox(
    db,
    {
      table: "media",
      entityType: "Media",
      eventType: "FileQueued",
      organizationId: input.organizationId,
      row: {
        entity_type: input.entityType,
        entity_id: input.entityId,
        category: input.category,
        local_path: input.localPath,
        remote_url: null,
        mime_type: input.mimeType,
        original_name: input.originalName,
        size_bytes: input.sizeBytes,
        visible_to_customer: input.visibleToCustomer ? 1 : 0,
        uploaded_by_user_id: input.userId,
        upload_status: "PENDING",
      },
      payload: { ...input, visibleToCustomer: input.visibleToCustomer ?? false },
    },
    ctx,
  );
  return { mediaId: id, outboxEventId };
}

export function listLocalMedia(db: LocalDbExecutor, organizationId: string, entityType: string, entityId: string) {
  return db.select<LocalMediaRow>(
    "SELECT * FROM media WHERE organization_id = ? AND entity_type = ? AND entity_id = ? AND deleted_at IS NULL ORDER BY created_at",
    [organizationId, entityType, entityId],
  );
}

// Only files captured on THIS device can be uploaded from it; rows pulled from other devices have no local copy here.
export function listLocalMediaPendingUpload(db: LocalDbExecutor, organizationId: string, deviceId: string, limit = 20) {
  return db.select<LocalMediaRow>(
    "SELECT * FROM media WHERE organization_id = ? AND created_by_device_id = ? AND upload_status IN ('PENDING', 'ERROR') AND deleted_at IS NULL ORDER BY created_at LIMIT ?",
    [organizationId, deviceId, limit],
  );
}

export async function markLocalMediaUploaded(db: LocalDbExecutor, organizationId: string, mediaId: string, remoteUrl: string, now = new Date()) {
  await db.execute(
    "UPDATE media SET upload_status = 'UPLOADED', remote_url = ?, version = version + 1, updated_at = ? WHERE organization_id = ? AND id = ? AND upload_status <> 'UPLOADED'",
    [remoteUrl, now.toISOString(), organizationId, mediaId],
  );
}
