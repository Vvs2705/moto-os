import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { authenticateDevice, jsonError } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { MEDIA_ROOT, mediaFilePath, mediaUrl, storedFileName } from "@/lib/media-storage";

const MAX_BYTES = 25 * 1024 * 1024;
const allowedMime = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"]);
const extByMime: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" };

// POST /api/v1/sync/files (multipart: mediaId, file). The Media row must already exist from a FileQueued event.
// Idempotent: a second upload of an already stored media just returns its url.
export async function POST(request: Request) {
  try {
    const session = await authenticateDevice(request);
    const form = await request.formData();
    const mediaId = String(form.get("mediaId") ?? "");
    const file = form.get("file");
    if (!mediaId || !(file instanceof File)) return Response.json({ error: "mediaId e file são obrigatórios." }, { status: 400 });
    if (file.size === 0 || file.size > MAX_BYTES) return Response.json({ error: "Tamanho de arquivo inválido." }, { status: 400 });

    const media = await db.media.findFirst({ where: { id: mediaId, organizationId: session.organizationId } });
    if (!media) return Response.json({ error: "Mídia não encontrada; envie o evento FileQueued antes do arquivo." }, { status: 404 });
    if (!media.url.startsWith("device://")) return Response.json({ url: media.url, status: "ALREADY_UPLOADED" });

    const mime = file.type || media.mimeType;
    if (!allowedMime.has(mime)) return Response.json({ error: `Tipo não permitido: ${mime}` }, { status: 415 });
    if (file.size !== media.sizeBytes) return Response.json({ error: "Tamanho difere do registrado na fila." }, { status: 409 });

    const absolute = mediaFilePath(session.organizationId, storedFileName(mediaId, extByMime[mime]));
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, Buffer.from(await file.arrayBuffer()));

    const url = mediaUrl(mediaId);
    await db.media.update({ where: { id: media.id }, data: { url, mimeType: mime } });
    await db.auditLog.create({ data: { organizationId: session.organizationId, userId: session.userId, action: "sync.FileUploaded", entity: "Media", entityId: media.id, after: { url, deviceId: session.deviceId } } });
    return Response.json({ url, status: "UPLOADED" });
  } catch (error) {
    return jsonError(error);
  }
}
