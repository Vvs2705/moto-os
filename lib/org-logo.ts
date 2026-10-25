import path from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { getObject, objectBackend, putObject } from "./object-storage";

/**
 * A LOGO da oficina é PÚBLICA (aparece na landing do portal), então não usa o media-storage privado.
 *  - Produção: o mesmo armazenamento privado das fotos (lib/object-storage.ts); a logo é servida pela nossa
 *    rota pública GET /api/public/<slug>/logo, então o objeto em si não precisa de URL pública.
 *  - Dev/testes (sem chave de armazenamento): disco em PUBLIC_ASSETS_DIR (fallback .data/public).
 * Escolha automática pelas variáveis. A rota pública serve os bytes com cache curto.
 */
export const PUBLIC_ASSETS_ROOT = process.env.PUBLIC_ASSETS_DIR
  ? path.resolve(process.env.PUBLIC_ASSETS_DIR)
  : path.join(process.cwd(), ".data", "public");

const useObjectStore = () => objectBackend() !== "disk";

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
  if (useObjectStore()) {
    await putObject(relative, bytes, mimeType);
    return relative;
  }
  const absolute = path.join(PUBLIC_ASSETS_ROOT, relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, bytes);
  return relative;
}

/** Lê a logo pelo caminho relativo guardado em logoPath. Guarda contra traversal no disco. */
export async function readLogo(logoPath: string): Promise<Buffer | null> {
  if (useObjectStore()) return getObject(logoPath);
  const absolute = path.join(PUBLIC_ASSETS_ROOT, logoPath);
  if (!absolute.startsWith(PUBLIC_ASSETS_ROOT + path.sep)) return null; // ponytail: barra traversal via logoPath adulterado
  return readFile(absolute).catch(() => null);
}
