import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { get, put } from "@vercel/blob";

/**
 * Fotos das OS são PRIVADAS (LGPD): nunca ficam em `public/` e só saem por `GET /api/v1/media/:id`,
 * que valida sessão + tenant (achado MÉDIO da auditoria de 2026-08-23).
 *
 * Onde os bytes moram:
 *  - Produção (Vercel, sem disco persistente): Vercel Blob com `access: "private"` — o arquivo exige
 *    o token do servidor para ser lido; a URL do blob NUNCA chega ao cliente, só os bytes pela rota.
 *  - Dev/testes (sem BLOB_READ_WRITE_TOKEN): disco local em MEDIA_DIR (fallback .data/uploads).
 * A escolha é automática pela presença do token — o resto do app não sabe onde está o arquivo.
 */
export const MEDIA_ROOT = process.env.MEDIA_DIR
  ? path.resolve(process.env.MEDIA_DIR)
  : path.join(process.cwd(), ".data", "uploads");

const useBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const safeOrg = (organizationId: string) => organizationId.replace(/[^a-zA-Z0-9_-]/g, "_");
const safeName = (fileName: string) => path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");

/** Caminho absoluto no disco local. `organizationId` e `fileName` já saem sanitizados daqui. */
export function mediaFilePath(organizationId: string, fileName: string) {
  return path.join(MEDIA_ROOT, safeOrg(organizationId), safeName(fileName));
}

/** Pathname no Blob — derivado de id + nome sanitizado, nunca de input cru (sem traversal). */
const blobPathname = (organizationId: string, fileName: string) => `media/${safeOrg(organizationId)}/${safeName(fileName)}`;

/** URL pela qual o arquivo é servido — sempre pela rota autenticada. */
export const mediaUrl = (mediaId: string) => `/api/v1/media/${mediaId}`;

/** Guardamos a rota em `Media.url`; o nome físico do arquivo vem daqui. */
export function storedFileName(mediaId: string, ext: string) {
  return `${mediaId}.${ext}`;
}

/** Grava a foto (Blob privado em produção, disco no dev). Sobrescreve se já existir o mesmo nome. */
export async function saveMedia(organizationId: string, fileName: string, bytes: Buffer, contentType: string): Promise<void> {
  if (useBlob()) {
    await put(blobPathname(organizationId, fileName), bytes, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true });
    return;
  }
  const absolute = mediaFilePath(organizationId, fileName);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, bytes);
}

/** Lê a foto; null se não existir. Mesma guarda de traversal do disco e pathname derivado no Blob. */
export async function readMedia(organizationId: string, fileName: string): Promise<Buffer | null> {
  if (useBlob()) {
    try {
      const result = await get(blobPathname(organizationId, fileName), { access: "private" });
      if (!result || !result.stream) return null;
      return Buffer.from(await new Response(result.stream).arrayBuffer());
    } catch {
      return null;
    }
  }
  const absolute = mediaFilePath(organizationId, fileName);
  if (!absolute.startsWith(MEDIA_ROOT + path.sep)) return null;
  return readFile(absolute).catch(() => null);
}
