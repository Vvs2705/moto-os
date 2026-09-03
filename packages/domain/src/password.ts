// Política de senha do produto (definida pelo dono): mínimo 6 caracteres, com ao menos 1 letra
// maiúscula, 1 minúscula, 1 número e 1 caractere especial. Fonte única — usada no cadastro
// self-service, na troca de senha e no seed da oficina. Mensagens em português para a tela.

export const PASSWORD_MIN_LENGTH = 6;

/** Motivo da recusa (texto para a UI), ou null se a senha atende à política. */
export function passwordRejectionReason(password: string): string | null {
  if (!password || password.length < PASSWORD_MIN_LENGTH) return `A senha precisa de pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  if (!/[A-Z]/.test(password)) return "A senha precisa de pelo menos 1 letra maiúscula.";
  if (!/[a-z]/.test(password)) return "A senha precisa de pelo menos 1 letra minúscula.";
  if (!/[0-9]/.test(password)) return "A senha precisa de pelo menos 1 número.";
  if (!/[^A-Za-z0-9]/.test(password)) return "A senha precisa de pelo menos 1 caractere especial (ex.: ! @ # $ %).";
  return null;
}

export const isStrongPassword = (password: string): boolean => passwordRejectionReason(password) === null;

export function assertStrongPassword(password: string): void {
  const reason = passwordRejectionReason(password);
  if (reason) throw new Error(reason);
}
