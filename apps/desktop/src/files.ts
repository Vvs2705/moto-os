import { BaseDirectory, exists, mkdir, readFile, writeFile } from "@tauri-apps/plugin-fs";
import { listLocalMediaPendingUpload, markLocalMediaUploaded, registerLocalMedia, type LocalDbExecutor } from "../../../packages/database-local/src";
import { getDeviceToken } from "./auth";

// Mesma allowlist do servidor (packages/sync mediaMimeTypes): HEIC não sobe, então nem entra na fila.
const extByMime: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

// Flow: capture/select -> save under <AppData>/files/<entity>/<id>/ -> metadata row + FileQueued -> upload when online.
export async function saveLocalFile(db: LocalDbExecutor, input: { organizationId: string; entityType: string; entityId: string; category: string; userId: string; file: File; visibleToCustomer?: boolean }, ctx: { deviceId: string }) {
  const ext = extByMime[input.file.type];
  if (!ext) throw new Error(`Tipo de arquivo não permitido: ${input.file.type || "desconhecido"}`);
  const dir = `files/${input.entityType}/${input.entityId}`;
  const localPath = `${dir}/${globalThis.crypto.randomUUID()}.${ext}`;
  if (!(await exists(dir, { baseDir: BaseDirectory.AppData }))) await mkdir(dir, { baseDir: BaseDirectory.AppData, recursive: true });
  await writeFile(localPath, new Uint8Array(await input.file.arrayBuffer()), { baseDir: BaseDirectory.AppData });
  return registerLocalMedia(
    db,
    { organizationId: input.organizationId, entityType: input.entityType, entityId: input.entityId, category: input.category, localPath, mimeType: input.file.type, originalName: input.file.name, sizeBytes: input.file.size, userId: input.userId, visibleToCustomer: input.visibleToCustomer },
    ctx,
  );
}

export async function uploadPendingMedia(db: LocalDbExecutor, organizationId: string, deviceId: string, apiBaseUrl: string) {
  const token = await getDeviceToken();
  if (!token) throw new Error("Este computador ainda não tem acesso ao servidor. Entre uma vez com internet para sincronizar.");
  let uploaded = 0;
  let failed = 0;
  for (const media of await listLocalMediaPendingUpload(db, organizationId, deviceId)) {
    // The FileQueued event must be ACKed first (server needs the Media row); otherwise leave it for the next pass.
    const [queued] = await db.select<{ status: string }>("SELECT status FROM sync_outbox WHERE entity_id = ? AND event_type = 'FileQueued'", [media.id]);
    if (queued && queued.status !== "SYNCED") continue;
    try {
      const bytes = await readFile(media.local_path, { baseDir: BaseDirectory.AppData });
      const form = new FormData();
      form.set("mediaId", media.id);
      form.set("file", new File([bytes as BlobPart], media.original_name, { type: media.mime_type }));
      const res = await fetch(`${apiBaseUrl}/api/v1/sync/files`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Falha ao enviar a foto (erro ${res.status} no servidor).`);
      const body = (await res.json()) as { url: string };
      await markLocalMediaUploaded(db, organizationId, media.id, body.url);
      uploaded += 1;
    } catch (error) {
      failed += 1;
      await db.execute("UPDATE media SET upload_status = 'ERROR', updated_at = ? WHERE id = ?", [new Date().toISOString(), media.id]);
      console.error("upload failed", media.id, error);
    }
  }
  return { uploaded, failed };
}
