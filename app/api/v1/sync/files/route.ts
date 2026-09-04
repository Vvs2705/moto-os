import { ApiAuthError, authenticateDevice } from "@/lib/api-auth";
import { assertWritable } from "@/lib/billing";
import { db } from "@/lib/db";
import { extByMime, mediaUrl, saveMedia, sniffMediaMime, storedFileName } from "@/lib/media-storage";
import { safeJsonError } from "@/lib/sync/errors";

// Limite real da Vercel para o corpo de uma função é 4,5 MB; 25 MB só fazia a foto grande morrer em erro no desktop.
const MAX_BYTES = 4 * 1024 * 1024;

// POST /api/v1/sync/files (multipart: mediaId, file). The Media row must already exist from a FileQueued event.
// Idempotent: a second upload of an already stored media just returns its url.
// O tipo que vale é o DECLARADO no FileQueued (allowlist) e ele tem de bater com os magic bytes do arquivo —
// o Content-Type do multipart é ignorado (XSS armazenado de 2026-09-03: HTML rotulado como foto).
export async function POST(request: Request) {
  try {
    const session = await authenticateDevice(request);
    await assertWritable(session.organizationId).catch((e: unknown) => { throw new ApiAuthError(e instanceof Error ? e.message : "Assinatura inativa.", 402); });
    const form = await request.formData();
    const mediaId = String(form.get("mediaId") ?? "");
    const file = form.get("file");
    if (!mediaId || !(file instanceof File)) return Response.json({ error: "mediaId e file são obrigatórios." }, { status: 400 });
    if (file.size === 0) return Response.json({ error: "Arquivo vazio." }, { status: 400 });
    if (file.size > MAX_BYTES) return Response.json({ error: "Arquivo acima de 4 MB. Reduza a foto antes de enviar." }, { status: 413 });

    const media = await db.media.findFirst({ where: { id: mediaId, organizationId: session.organizationId } });
    if (!media) return Response.json({ error: "Mídia não encontrada; envie o evento FileQueued antes do arquivo." }, { status: 404 });
    if (!media.url.startsWith("device://")) return Response.json({ url: media.url, status: "ALREADY_UPLOADED" });

    const ext = extByMime[media.mimeType];
    if (!ext) return Response.json({ error: `Tipo não permitido: ${media.mimeType}` }, { status: 415 });
    if (file.size !== media.sizeBytes) return Response.json({ error: "Tamanho difere do registrado na fila." }, { status: 409 });

    const bytes = Buffer.from(await file.arrayBuffer());
    if (sniffMediaMime(bytes) !== media.mimeType) return Response.json({ error: "Arquivo não corresponde ao tipo declarado." }, { status: 415 });

    await saveMedia(session.organizationId, storedFileName(mediaId, ext), bytes, media.mimeType);

    const url = mediaUrl(mediaId);
    await db.media.update({ where: { id: media.id }, data: { url } });
    await db.auditLog.create({ data: { organizationId: session.organizationId, userId: session.userId, action: "sync.FileUploaded", entity: "Media", entityId: media.id, after: { url, deviceId: session.deviceId } } });
    return Response.json({ url, status: "UPLOADED" });
  } catch (error) {
    return safeJsonError(error);
  }
}
