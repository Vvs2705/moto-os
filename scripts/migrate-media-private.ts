/**
 * Migração única: tira os arquivos já enviados de `public/uploads` (servidos estaticamente,
 * sem autenticação) para o diretório privado, e reescreve `Media.url` para a rota autenticada.
 * Fecha o achado MÉDIO da auditoria de 2026-08-23 também para o acervo antigo.
 *
 * Uso:  DATABASE_URL=... npx tsx scripts/migrate-media-private.ts [--dry-run]
 */
import { PrismaClient } from "@prisma/client";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { mediaFilePath, mediaUrl, storedFileName } from "../lib/media-storage";

const db = new PrismaClient();
const dryRun = process.argv.includes("--dry-run");
const PUBLIC_UPLOADS = path.join(process.cwd(), "public", "uploads");

const extByMime: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf",
};

async function main() {
  const rows = await db.media.findMany({ where: { url: { startsWith: "/uploads/" } } });
  console.log(`${rows.length} registro(s) apontando para a pasta pública.`);

  let moved = 0;
  for (const media of rows) {
    const source = path.join(process.cwd(), "public", media.url.replace(/^\//, ""));
    const ext = extByMime[media.mimeType] ?? (path.extname(source).replace(".", "") || "bin");
    const target = mediaFilePath(media.organizationId, storedFileName(media.id, ext));
    const exists = await stat(source).then(() => true).catch(() => false);

    console.log(`${dryRun ? "[dry] " : ""}${media.id}  ${media.url}  ->  ${mediaUrl(media.id)}${exists ? "" : "  (arquivo ausente no disco)"}`);
    if (dryRun) continue;

    if (exists) {
      await mkdir(path.dirname(target), { recursive: true });
      await rename(source, target);
      moved += 1;
    }
    await db.media.update({ where: { id: media.id }, data: { url: mediaUrl(media.id) } });
  }

  // sobras: qualquer arquivo remanescente na pasta pública não deve continuar servido
  const leftovers = await listFiles(PUBLIC_UPLOADS);
  const orphans = leftovers.filter((f) => !f.endsWith(".gitkeep"));
  if (orphans.length > 0) {
    console.log(`\n${orphans.length} arquivo(s) órfão(s) ainda em public/uploads:`);
    for (const file of orphans) {
      console.log(`  ${dryRun ? "[dry] removeria " : "removendo "}${path.relative(process.cwd(), file)}`);
      if (!dryRun) await rm(file, { force: true });
    }
  }

  console.log(`\n${dryRun ? "Simulação concluída." : `Concluído: ${moved} arquivo(s) movido(s), ${rows.length} URL(s) reescrita(s).`}`);
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full)));
    else out.push(full);
  }
  return out;
}

main().finally(() => db.$disconnect());
