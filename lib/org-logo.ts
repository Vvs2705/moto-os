import path from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { get, put } from "@vercel/blob";

/**
 * A LOGO da oficina é PÚBLICA (aparece na landing do portal), então não usa o media-storage privado.
 *  - Produção (Vercel): Vercel Blob com `access: "private"` (o store é privado; a logo é servida pela nossa
 *    rota pública GET /api/public/<slug>/logo, então o blob em si não precisa de URL pública).
 *  - Dev/testes (sem BLOB_READ_WRITE_TOKEN): disco em PUBLIC_ASSETS_DIR (fallback .data/public).
 * Escolha automática pela presença do token. A rota pública serve os bytes com cache curto.
 */
export const PUBLIC_ASSETS_ROOT = process.env.PUBLIC_ASSETS_DIR
  ? path.resolve(process.env.PUBLIC_ASSETS_DIR)
  : path.join(process.cwd(), ".data", "public");

const useBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
};

export const isAllowedLogoMime = (mime: string) => mime in MIME_EXT;
export const logoMimeForPath = (logoPath: string) => EXT_MIME[logoPath.split(".").pop() ?? ""] ?? "application/octet-stream";

/**
 * Grava a logo e devolve o caminho relativo para salvar em Organization.logoPath.
 * O nome é derivado do organizationId (NUNCA de input do usuário) — sem path traversal.
 * Um org só tem uma logo (sobrescreve).
 */
export async function saveLogo(organizationId: string, mimeType: string, bytes: Buffer): Promise<string> {
  const ext = MIME_EXT[mimeType];
  if (!ext) throw new Error("Formato de logo não permitido.");
  const safeOrg = organizationId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const relative = `logos/${safeOrg}.${ext}`;
  if (useBlob()) {
    await put(relative, bytes, { access: "private", contentType: mimeType, addRandomSuffix: false, allowOverwrite: true });
    return relative;
  }
  const absolute = path.join(PUBLIC_ASSETS_ROOT, relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, bytes);
  return relative;
}

/** Lê a logo pelo caminho relativo guardado em logoPath. Guarda contra traversal no disco. */
export async function readLogo(logoPath: string): Promise<Buffer | null> {
  if (useBlob()) {
    try {
      const result = await get(logoPath, { access: "private" });
      if (!result || !result.stream) return null;
      return Buffer.from(await new Response(result.stream).arrayBuffer());
    } catch {
      return null;
    }
  }
  const absolute = path.join(PUBLIC_ASSETS_ROOT, logoPath);
  if (!absolute.startsWith(PUBLIC_ASSETS_ROOT + path.sep)) return null; // ponytail: barra traversal via logoPath adulterado
  return readFile(absolute).catch(() => null);
}
