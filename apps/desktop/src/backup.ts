import { appConfigDir, join } from "@tauri-apps/api/path";
import { BaseDirectory, mkdir, readDir, remove } from "@tauri-apps/plugin-fs";
import { backupFileName, isBackupDoneForDay, selectBackupsToDelete, type LocalDbExecutor } from "../../../packages/database-local/src";

const KEEP = 14;

// Daily on startup: VACUUM INTO writes a consistent snapshot even while the app is using the database.
export async function runDailyBackup(db: LocalDbExecutor, now = new Date()) {
  await mkdir("backups", { baseDir: BaseDirectory.AppConfig, recursive: true });
  const entries = await readDir("backups", { baseDir: BaseDirectory.AppConfig });
  const names = entries.filter((e) => e.isFile).map((e) => e.name);
  if (isBackupDoneForDay(names, now)) return { created: null, deleted: [] as string[] };

  const target = await join(await appConfigDir(), "backups", backupFileName(now));
  await db.execute(`VACUUM INTO '${target.replaceAll("'", "''")}'`);

  const deleted = selectBackupsToDelete([...names, backupFileName(now)], KEEP);
  for (const name of deleted) await remove(`backups/${name}`, { baseDir: BaseDirectory.AppConfig });
  return { created: target, deleted };
}
