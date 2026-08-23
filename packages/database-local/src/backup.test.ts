import { describe, expect, it } from "vitest";
import { backupFileName, isBackupDoneForDay, selectBackupsToDelete } from "./backup";

describe("backup policy", () => {
  it("names backups by day and detects an existing daily backup", () => {
    const d = new Date("2026-08-23T14:05:00");
    expect(backupFileName(d)).toBe("backup-2026-08-23-1405.db");
    expect(isBackupDoneForDay(["backup-2026-08-23-0900.db", "junk.txt"], d)).toBe(true);
    expect(isBackupDoneForDay(["backup-2026-08-22-0900.db"], d)).toBe(false);
  });

  it("keeps the newest N backups and ignores foreign files", () => {
    const names = ["backup-2026-08-20-0900.db", "backup-2026-08-23-0900.db", "notes.txt", "backup-2026-08-21-0900.db", "backup-2026-08-22-0900.db"];
    expect(selectBackupsToDelete(names, 2).sort()).toEqual(["backup-2026-08-20-0900.db", "backup-2026-08-21-0900.db"]);
    expect(selectBackupsToDelete(names, 10)).toEqual([]);
  });
});
