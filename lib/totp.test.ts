import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, generateRecoveryCodes, generateSecret, hashRecoveryCode, hotp, matchRecoveryCode, otpauthUri, verifyTotp } from "./totp";

// Vetores oficiais da RFC 6238 (Apêndice B), SHA1, segredo ASCII "12345678901234567890", truncados a 6 dígitos.
const SECRET = Buffer.from("12345678901234567890", "ascii");
const SECRET_B32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const VECTORS: [number, string][] = [
  [59, "287082"], [1111111109, "081804"], [1111111111, "050471"],
  [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"],
];

describe("base32", () => {
  it("codifica e decodifica o segredo da RFC", () => {
    expect(base32Encode(SECRET)).toBe(SECRET_B32);
    expect(base32Decode(SECRET_B32)).toEqual(SECRET);
    expect(base32Decode(base32Encode(Buffer.from([0, 255, 7, 128, 1])))).toEqual(Buffer.from([0, 255, 7, 128, 1]));
  });
  it("segredo gerado tem 20 bytes (32 caracteres base32)", () => {
    const s = generateSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s)).toHaveLength(20);
  });
});

describe("TOTP RFC 6238", () => {
  it.each(VECTORS)("T=%i → %s", (t, code) => {
    expect(hotp(SECRET, Math.floor(t / 30))).toBe(code);
    expect(verifyTotp(SECRET_B32, code, t * 1000)).toBe(Math.floor(t / 30));
  });
  it("aceita ±1 passo e recusa ±2", () => {
    const t = 1111111111 * 1000;
    expect(verifyTotp(SECRET_B32, "050471", t + 30_000)).toBe(37037037); // passo anterior
    expect(verifyTotp(SECRET_B32, "050471", t - 30_000)).toBe(37037037); // passo seguinte
    expect(verifyTotp(SECRET_B32, "050471", t + 60_000)).toBeNull();
    expect(verifyTotp(SECRET_B32, "050471", t - 60_000)).toBeNull();
  });
  it("tolera espaços e recusa formato inválido", () => {
    expect(verifyTotp(SECRET_B32, "050 471", 1111111111 * 1000)).not.toBeNull();
    expect(verifyTotp(SECRET_B32, "05047", 1111111111 * 1000)).toBeNull();
    expect(verifyTotp(SECRET_B32, "000000", 1111111111 * 1000)).toBeNull();
    expect(verifyTotp(SECRET_B32, "", 1111111111 * 1000)).toBeNull();
  });
  it("URI otpauth para o app autenticador", () => {
    expect(otpauthUri("dono@oficina.com", SECRET_B32)).toBe(
      `otpauth://totp/Moto-OS:dono%40oficina.com?secret=${SECRET_B32}&issuer=Moto-OS&digits=6&period=30`,
    );
  });
});

describe("códigos de recuperação", () => {
  it("gera 8 códigos únicos no formato XXXXX-XXXXX, sem I/O/0/1", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  });
  it("só o hash vai ao banco e casa mesmo com minúsculas/sem hífen", () => {
    const codes = generateRecoveryCodes();
    const hashes = codes.map(hashRecoveryCode);
    for (const h of hashes) {
      expect(h).toMatch(/^[0-9a-f]{16}:[0-9a-f]{64}$/);
      for (const c of codes) expect(h).not.toContain(c.replace("-", ""));
    }
    expect(matchRecoveryCode(codes[3], hashes)).toBe(3);
    expect(matchRecoveryCode(codes[3].toLowerCase().replace("-", ""), hashes)).toBe(3);
    expect(matchRecoveryCode("AAAAA-AAAAA", hashes)).toBe(-1);
    expect(matchRecoveryCode(codes[3], hashes.filter((_, i) => i !== 3))).toBe(-1); // consumido = removido
  });
});
