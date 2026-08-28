import path from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";

/**
 * A LOGO da oficina é PÚBLICA (aparece na landing do portal), então NÃO usa o
 * media-storage privado com auth. Fica num diretório de assets públicos próprio.
 * Em produção esse dir vive no volume do Fly (defina PUBLIC_ASSETS_DIR p/ o mount).
 */
export const PUBLIC_ASSETS_ROOT = process.env.PUBLIC_ASSETS_DIR
  ? path.resolve(process.env.PUBLIC_ASSETS_DIR)
  : path.join(process.cwd(), ".data", "public");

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
 * O nome do arquivo é derivado do organizationId (NUNCA de input do usuário),
 * então não há vetor de path traversal. Um org só tem uma logo (sobrescreve).
 */
export async function saveLogo(organizationId: string, mimeType: string, bytes: Buffer): Promise<string> {
  const ext = MIME_EXT[mimeType];
  if (!ext) throw new Error("Formato de logo não permitido.");
  const safeOrg = organizationId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const relative = `logos/${safeOrg}.${ext}`;
  const absolute = path.join(PUBLIC_ASSETS_ROOT, relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, bytes);
  return relative;
}

/** Lê a logo pelo caminho relativo guardado em logoPath. Guarda contra traversal. */
export async function readLogo(logoPath: string): Promise<Buffer | null> {
  const absolute = path.join(PUBLIC_ASSETS_ROOT, logoPath);
  if (!absolute.startsWith(PUBLIC_ASSETS_ROOT + path.sep)) return null; // ponytail: barra traversal via logoPath adulterado
  return readFile(absolute).catch(() => null);
}
