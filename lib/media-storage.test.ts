import { describe, expect, it } from "vitest";
import { extByMime, sniffMediaMime, storedFileName } from "./media-storage";
import { mediaMimeTypes } from "../packages/sync/src";

/**
 * XSS armazenado de 2026-09-03: HTML rotulado image/png subia e era servido inline na origem de produção.
 * O upload agora confere os magic bytes contra o MIME declarado; este teste falha se o sniff aceitar HTML.
 */
const bytes = (head: string, pad = 16) => Uint8Array.from([...head].map((c) => c.charCodeAt(0)).concat(new Array(pad).fill(0)));

describe("tipo real do arquivo (magic bytes)", () => {
  it.each([
    ["image/jpeg", Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(12).fill(0)])],
    ["image/png", Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(8).fill(0)])],
    ["image/webp", bytes("RIFF\0\0\0\0WEBPVP8 ")],
    ["application/pdf", bytes("%PDF-1.7")],
  ])("reconhece %s", (mime, data) => {
    expect(sniffMediaMime(data)).toBe(mime);
  });

  it("recusa HTML, SVG e arquivo curto — mesmo rotulados como foto", () => {
    expect(sniffMediaMime(bytes("<!doctype html><script>1</script>"))).toBeNull();
    expect(sniffMediaMime(bytes("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeNull();
    expect(sniffMediaMime(Uint8Array.from([0xff, 0xd8, 0xff]))).toBeNull();
    expect(sniffMediaMime(bytes("RIFF\0\0\0\0AVI LIST"))).toBeNull(); // RIFF que não é WEBP
  });

  it("toda entrada da allowlist do contrato tem extensão, e nada fora dela", () => {
    for (const mime of mediaMimeTypes) expect(extByMime[mime]).toBeTruthy();
    expect(extByMime["text/html"]).toBeUndefined();
    expect(extByMime["image/heic"]).toBeUndefined();
    // nome físico nunca vem do path do dispositivo
    expect(storedFileName("abc", "png")).toBe("abc.png");
  });
});
