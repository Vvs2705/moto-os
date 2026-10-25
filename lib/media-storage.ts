import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { deleteObjects, deleteObjectsByPrefix, getObject, objectBackend, putObject } from "./object-storage";
import type { MediaMimeType } from "@/packages/sync/src";

/**
 * Fotos das OS são PRIVADAS (LGPD): nunca ficam em `public/` e só saem por `GET /api/v1/media/:id`,
 * que valida sessão + tenant (achado MÉDIO da auditoria de 2026-08-23).
 *
 * Onde os bytes moram:
 *  - Produção (sem disco persistente): bucket privado do Supabase Storage ou, até o corte, Vercel Blob
 *    privado (ver lib/object-storage.ts). O arquivo exige a chave do servidor; a URL NUNCA chega ao
 *    cliente, só os bytes pela rota.
 *  - Dev/testes (sem chave de armazenamento): disco local em MEDIA_DIR (fallback .data/uploads).
 * A escolha é automática pelas variáveis — o resto do app não sabe onde está o arquivo.
 */
export const MEDIA_ROOT = process.env.MEDIA_DIR
  ? path.resolve(process.env.MEDIA_DIR)
  : path.join(process.cwd(), ".data", "uploads");

const useObjectStore = () => objectBackend() !== "disk";
const safeOrg = (organizationId: string) => organizationId.replace(/[^a-zA-Z0-9_-]/g, "_");
const safeName = (fileName: string) => path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");

/** Caminho absoluto no disco local. `organizationId` e `fileName` já saem sanitizados daqui. */
export function mediaFilePath(organizationId: string, fileName: string) {
  return path.join(MEDIA_ROOT, safeOrg(organizationId), safeName(fileName));
}

/** Chave no armazenamento — derivada de id + nome sanitizado, nunca de input cru (sem traversal). */
const blobPathname = (organizationId: string, fileName: string) => `media/${safeOrg(organizationId)}/${safeName(fileName)}`;

/** URL pela qual o arquivo é servido — sempre pela rota autenticada. */
export const mediaUrl = (mediaId: string) => `/api/v1/media/${mediaId}`;

/** Guardamos a rota em `Media.url`; o nome físico do arquivo vem daqui (só id + extensão do MIME, nunca do path do dispositivo). */
export function storedFileName(mediaId: string, ext: string) {
  return `${mediaId}.${ext}`;
}

/** Extensão por MIME aceito. `undefined` = MIME fora da allowlist (linha antiga ou forjada): não servir. */
export const extByMime: Record<string, string | undefined> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

/**
 * Tipo real do arquivo pelos magic bytes (XSS armazenado de 2026-09-03: HTML rotulado image/png era
 * servido inline na origem de produção). Só o que dá para conferir entra: JPEG, PNG, WEBP, PDF.
 */
export function sniffMediaMime(bytes: Uint8Array): MediaMimeType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "%PDF") return "application/pdf";
  return null;
}

/** Grava a foto (armazenamento privado em produção, disco no dev). Sobrescreve se já existir o mesmo nome. */
export async function saveMedia(organizationId: string, fileName: string, bytes: Buffer, contentType: string): Promise<void> {
  if (useObjectStore()) {
    await putObject(blobPathname(organizationId, fileName), bytes, contentType);
    return;
  }
  const absolute = mediaFilePath(organizationId, fileName);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, bytes);
}

/** Lê a foto; null se não existir. Mesma guarda de traversal do disco e chave derivada no armazenamento. */
export async function readMedia(organizationId: string, fileName: string): Promise<Buffer | null> {
  if (useObjectStore()) return getObject(blobPathname(organizationId, fileName));
  const absolute = mediaFilePath(organizationId, fileName);
  if (!absolute.startsWith(MEDIA_ROOT + path.sep)) return null;
  return readFile(absolute).catch(() => null);
}

/** Apaga os arquivos de mídia (LGPD). Nome que não existe é ignorado. */
export async function deleteMedia(organizationId: string, fileNames: string[]): Promise<void> {
  if (fileNames.length === 0) return;
  if (useObjectStore()) {
    await deleteObjects(fileNames.map((f) => blobPathname(organizationId, f)));
    return;
  }
  for (const f of fileNames) {
    const absolute = mediaFilePath(organizationId, f);
    if (absolute.startsWith(MEDIA_ROOT + path.sep)) await rm(absolute, { force: true });
  }
}

/** Apaga TODA a mídia da organização (anonimização após o prazo de guarda). Devolve quantos arquivos saíram. */
export async function deleteOrganizationMedia(organizationId: string): Promise<number> {
  if (useObjectStore()) return deleteObjectsByPrefix(`media/${safeOrg(organizationId)}`);
  const dir = path.join(MEDIA_ROOT, safeOrg(organizationId));
  if (!dir.startsWith(MEDIA_ROOT + path.sep)) return 0;
  await rm(dir, { recursive: true, force: true });
  return 0;
}
