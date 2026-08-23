const pattern = /^backup-(\d{4}-\d{2}-\d{2})-\d{4}\.db$/;

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function backupFileName(now: Date) {
  return `backup-${day(now)}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}.db`;
}

export function isBackupDoneForDay(fileNames: string[], now: Date) {
  return fileNames.some((name) => pattern.exec(name)?.[1] === day(now));
}

export function selectBackupsToDelete(fileNames: string[], keep: number) {
  const backups = fileNames.filter((n) => pattern.test(n)).sort();
  return backups.slice(0, Math.max(0, backups.length - keep));
}
