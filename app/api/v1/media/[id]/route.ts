import { authenticateDevice } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { extByMime, readMedia, storedFileName } from "@/lib/media-storage";
import { getActiveSession } from "@/lib/session";
import { safeJsonError } from "@/lib/sync/errors";

/**
 * GET /api/v1/media/:id — único caminho de leitura de um arquivo enviado.
 * Aceita a sessão por cookie (app web) OU o token de dispositivo (desktop),
 * e só entrega se a mídia pertencer à organização de quem pediu.
 * Nome físico e Content-Type saem SÓ de media.id + extensão do MIME da allowlist — nunca de url/localPath
 * (XSS armazenado de 2026-09-03). Enquanto o arquivo não subiu (url device://) a resposta é 404.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;

    // web (cookie) primeiro — getActiveSession reconfirma associação viva + usuário ativo (cookie assinado não basta);
    // sem sessão web válida, tenta o Bearer do desktop
    const webSession = await getActiveSession();
    const organizationId = webSession?.organizationId ?? (await authenticateDevice(request)).organizationId;

    const media = await db.media.findFirst({ where: { id, organizationId } });
    const ext = media ? extByMime[media.mimeType] : undefined;
    if (!media || !ext || media.url.startsWith("device://")) return Response.json({ error: "Arquivo não encontrado." }, { status: 404 });

    const bytes = await readMedia(organizationId, storedFileName(media.id, ext));
    if (!bytes) return Response.json({ error: "Arquivo indisponível no servidor." }, { status: 404 });

    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": media.mimeType,
        "content-length": String(bytes.byteLength),
        "content-disposition": `inline; filename="${encodeURIComponent(media.originalName)}"`,
        // o navegador não pode "adivinhar" outro tipo além do declarado
        "x-content-type-options": "nosniff",
        // conteúdo pessoal: nunca em cache compartilhado
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    return safeJsonError(error);
  }
}
