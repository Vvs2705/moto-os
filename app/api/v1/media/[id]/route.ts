import { readFile } from "node:fs/promises";
import path from "node:path";
import { authenticateDevice, jsonError } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { MEDIA_ROOT, mediaFilePath } from "@/lib/media-storage";
import { getSession } from "@/lib/session";

/**
 * GET /api/v1/media/:id — único caminho de leitura de um arquivo enviado.
 * Aceita a sessão por cookie (app web) OU o token de dispositivo (desktop),
 * e só entrega se a mídia pertencer à organização de quem pediu.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;

    // web (cookie) primeiro; se não houver, tenta o Bearer do desktop
    const webSession = await getSession();
    const organizationId = webSession?.organizationId ?? (await authenticateDevice(request)).organizationId;

    const media = await db.media.findFirst({ where: { id, organizationId } });
    if (!media) return Response.json({ error: "Arquivo não encontrado." }, { status: 404 });

    const fileName = path.basename(media.url.startsWith("/api/") ? `${media.id}.${extOf(media.mimeType)}` : media.url);
    const absolute = mediaFilePath(organizationId, fileName);
    if (!absolute.startsWith(MEDIA_ROOT)) return Response.json({ error: "Caminho inválido." }, { status: 400 });

    const bytes = await readFile(absolute).catch(() => null);
    if (!bytes) return Response.json({ error: "Arquivo indisponível no servidor." }, { status: 404 });

    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": media.mimeType,
        "content-length": String(bytes.byteLength),
        "content-disposition": `inline; filename="${encodeURIComponent(media.originalName)}"`,
        // conteúdo pessoal: nunca em cache compartilhado
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

function extOf(mimeType: string) {
  return { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" }[mimeType] ?? "bin";
}
