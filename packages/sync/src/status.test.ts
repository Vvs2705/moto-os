import { describe, expect, it } from "vitest";
import { formatSyncIndicator, outboxBackoffMs } from "./status";

describe("outbox backoff", () => {
  it("doubles from 5s and caps at 10 minutes", () => {
    expect(outboxBackoffMs(1)).toBe(5_000);
    expect(outboxBackoffMs(2)).toBe(10_000);
    expect(outboxBackoffMs(4)).toBe(40_000);
    expect(outboxBackoffMs(20)).toBe(600_000);
  });
});

describe("sync indicator", () => {
  it("renders the spec states", () => {
    expect(formatSyncIndicator({ online: true, pending: 0, syncing: 0, error: 0, lastSyncedAt: null })).toBe("ONLINE — SINCRONIZADO");
    expect(formatSyncIndicator({ online: false, pending: 17, syncing: 0, error: 0, lastSyncedAt: null })).toBe("OFFLINE — 17 ALTERAÇÕES PENDENTES");
    expect(formatSyncIndicator({ online: true, pending: 9, syncing: 0, error: 0, batchTotal: 17, lastSyncedAt: null })).toBe("ONLINE — 9 ALTERAÇÕES PENDENTES");
    expect(formatSyncIndicator({ online: true, pending: 0, syncing: 9, error: 0, batchTotal: 17, lastSyncedAt: null })).toBe("SINCRONIZANDO — 8 DE 17");
    expect(formatSyncIndicator({ online: true, pending: 3, syncing: 0, error: 2, lastSyncedAt: null })).toBe("ERRO DE SINCRONIZAÇÃO — 2 ITENS");
  });
});
