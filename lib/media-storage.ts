import path from "node:path";

/**
 * Arquivos enviados NÃO ficam em `public/` — lá o Next os serviria estaticamente,
 * sem sessão, sem checagem de organização e sem expiração (achado MÉDIO da auditoria
 * de 2026-08-23, com implicação de LGPD). Ficam num diretório privado e só saem por
 * `GET /api/v1/media/:id`, que valida sessão + tenant.
 */
export const MEDIA_ROOT = process.env.MEDIA_DIR
  ? path.resolve(process.env.MEDIA_DIR)
  : path.join(process.cwd(), ".data", "uploads");

/** Caminho absoluto do arquivo. `organizationId` e `fileName` são sanitizados pelo chamador. */
export function mediaFilePath(organizationId: string, fileName: string) {
  const safeOrg = organizationId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(MEDIA_ROOT, safeOrg, safeName);
}

/** URL pela qual o arquivo é servido — sempre pela rota autenticada. */
export const mediaUrl = (mediaId: string) => `/api/v1/media/${mediaId}`;

/** Só o nome do arquivo é guardado em `Media.url`? Não: guardamos a rota. O caminho físico vem daqui. */
export function storedFileName(mediaId: string, ext: string) {
  return `${mediaId}.${ext}`;
}
