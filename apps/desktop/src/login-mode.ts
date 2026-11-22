export type LoginMode = "online" | "offline";

export type LoginButtons = {
  /** Modo do botão principal — nunca nulo: o primeiro acesso não pode ficar sem botão. */
  primary: LoginMode;
  /** Rótulo do botão principal. */
  primaryLabel: "Entrar" | "Entrar sem internet" | "Tentar mesmo assim";
  /** Modo do botão secundário, ou null quando não há secundário. */
  secondary: LoginMode | null;
  /** Secundário visível, mas desabilitado (offline sem acesso salvo neste computador). */
  secondaryDisabled: boolean;
  /** Sem internet e sem acesso salvo: mostrar o aviso do primeiro acesso. */
  firstAccessOffline: boolean;
};

/**
 * Regra dos botões do login do app da oficina.
 * `navigator.onLine` pode dar falso negativo (VPN, portal cativo, WebView2), então sem internet e sem acesso salvo o
 * principal continua sendo o login online, com o rótulo "Tentar mesmo assim".
 */
export function loginButtons(online: boolean, hasStored: boolean): LoginButtons {
  if (online) return { primary: "online", primaryLabel: "Entrar", secondary: "offline", secondaryDisabled: !hasStored, firstAccessOffline: false };
  if (hasStored) return { primary: "offline", primaryLabel: "Entrar sem internet", secondary: "online", secondaryDisabled: false, firstAccessOffline: false };
  return { primary: "online", primaryLabel: "Tentar mesmo assim", secondary: null, secondaryDisabled: false, firstAccessOffline: true };
}
