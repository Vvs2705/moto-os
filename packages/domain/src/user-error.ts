/**
 * Erro de negócio com texto para o operador. Em produção o Next não repassa `error.message` de Server Action ao
 * navegador (troca por um aviso genérico em inglês), mas respeita o `digest` que o erro já traz. A mensagem vai
 * no digest com um prefixo; a tela de erro só mostra o que tem o prefixo, nunca o texto cru de erro inesperado.
 */
export const USER_ERROR_PREFIX = "MOTOOS_USER:";

export class UserError extends Error {
  readonly digest: string;
  constructor(message: string) {
    super(message);
    this.name = "UserError";
    this.digest = USER_ERROR_PREFIX + encodeURIComponent(message);
  }
}

export const userError = (message: string) => new UserError(message);

/** Texto do erro de negócio a partir do digest, ou null para erro inesperado (a tela mostra texto genérico). */
export function userErrorMessage(digest: string | null | undefined): string | null {
  if (!digest?.startsWith(USER_ERROR_PREFIX)) return null;
  try {
    return decodeURIComponent(digest.slice(USER_ERROR_PREFIX.length).split("@")[0]) || null;
  } catch {
    return null;
  }
}
