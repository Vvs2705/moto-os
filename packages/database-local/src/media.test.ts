import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { makeNodeExecutor } from "../test/executor";
import { ensureDeviceId, initializeLocalDatabase } from "./bootstrap";
import { bindDeviceToOrganization } from "./devices";
import { listLocalMedia, listLocalMediaPendingUpload, markLocalMediaUploaded, registerLocalMedia } from "./media";

describe("local media", () => {
  it("registers a local file, queues it for upload and confirms the remote url later", async () => {
    const db = new DatabaseSync(":memory:");
    const executor = makeNodeExecutor(db);
    await initializeLocalDatabase(executor);
    const deviceId = await ensureDeviceId(executor);
    await bindDeviceToOrganization(executor, { deviceId, organizationId: "org-1", name: "Balcao", platform: "windows", appVersion: "0.1.0" });

    const { mediaId } = await registerLocalMedia(executor, { organizationId: "org-1", entityType: "WorkOrder", entityId: "wo-1", category: "ENTRADA", localPath: "files/wo-1/foto1.jpg", mimeType: "image/jpeg", originalName: "foto1.jpg", sizeBytes: 12345, userId: "user-1" }, { deviceId });

    expect(await listLocalMedia(executor, "org-1", "WorkOrder", "wo-1")).toMatchObject([{ id: mediaId, upload_status: "PENDING", remote_url: null, visible_to_customer: 0 }]);
    expect((await listLocalMediaPendingUpload(executor, "org-1", deviceId)).map((m) => m.id)).toEqual([mediaId]);
    expect(db.prepare("SELECT event_type FROM sync_outbox WHERE entity_id = ?").get(mediaId)).toEqual({ event_type: "FileQueued" });

    await markLocalMediaUploaded(executor, "org-1", mediaId, "https://cdn/x.jpg");
    expect(await listLocalMedia(executor, "org-1", "WorkOrder", "wo-1")).toMatchObject([{ upload_status: "UPLOADED", remote_url: "https://cdn/x.jpg" }]);
    expect(await listLocalMediaPendingUpload(executor, "org-1", deviceId)).toEqual([]);
  });
});
