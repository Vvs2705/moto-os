/** Canal único de suporte da plataforma (Zoho Mail da VSTACK). Web, e-mails e app desktop leem daqui. */
export const SUPPORT_EMAIL = "suporte@vstack-solutions.com.br";

/** Link mailto com assunto opcional (já codificado). */
export function supportMailto(assunto?: string): string {
  return assunto ? `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(assunto)}` : `mailto:${SUPPORT_EMAIL}`;
}
