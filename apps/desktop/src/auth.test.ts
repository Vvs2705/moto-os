import { describe, expect, it, vi } from "vitest";

// auth.ts fala com o Tauri no topo do modulo; nada disso e chamado por este teste.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const { assertSecureApiBaseUrl } = await import("./auth");

describe("assertSecureApiBaseUrl", () => {
  it("aceita https e o loopback do desenvolvimento", () => {
    for (const url of ["https://moto-os-v-stack-solution.vercel.app", "http://localhost:3000", "http://127.0.0.1:3077"]) {
      expect(() => assertSecureApiBaseUrl(url)).not.toThrow();
    }
  });

  it("recusa o servidor http da LAN da oficina, onde senha e token trafegam abertos", () => {
    expect(() => assertSecureApiBaseUrl("http://192.168.0.20:3000")).toThrow(/https/);
  });

  it("recusa endereco malformado em vez de deixar o fetch falhar opaco", () => {
    expect(() => assertSecureApiBaseUrl("servidor-da-oficina")).toThrow(/inv/i);
  });
});
