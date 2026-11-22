import { describe, expect, it } from "vitest";
import { loginButtons } from "./login-mode";

describe("loginButtons", () => {
  it("online com acesso salvo: Entrar + Entrar sem internet habilitado", () => {
    expect(loginButtons(true, true)).toEqual({ primary: "online", primaryLabel: "Entrar", secondary: "offline", secondaryDisabled: false, firstAccessOffline: false });
  });
  it("online sem acesso salvo: Entrar + Entrar sem internet desabilitado", () => {
    expect(loginButtons(true, false)).toMatchObject({ primary: "online", secondary: "offline", secondaryDisabled: true, firstAccessOffline: false });
  });
  it("offline com acesso salvo: Entrar sem internet é o principal, online vira secundário", () => {
    expect(loginButtons(false, true)).toMatchObject({ primary: "offline", primaryLabel: "Entrar sem internet", secondary: "online", secondaryDisabled: false });
  });
  it("offline sem acesso salvo: nunca fica sem botão — Tentar mesmo assim (online)", () => {
    expect(loginButtons(false, false)).toEqual({ primary: "online", primaryLabel: "Tentar mesmo assim", secondary: null, secondaryDisabled: false, firstAccessOffline: true });
  });
});
