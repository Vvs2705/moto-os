// Perfil público da oficina (landing page do portal). O slug é o link personalizado:
// moto-os.com/<slug>. Como o slug mora na raiz da URL, não pode colidir com nenhuma rota do app.

export const RESERVED_SLUGS = new Set([
  "api", "audit", "cash", "customers", "finance", "inventory", "login", "logout", "orders",
  "portal", "quotes", "reports", "settings", "vehicles", "yard", "admin", "app", "www",
  "assets", "static", "public", "favicon.ico", "robots.txt", "sitemap.xml", "sobre", "termos",
  "privacidade", "contato", "verificar-email", "signup", "cadastro", "entrar", "conta", "billing", "planos",
]);

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/;

/** Gera um slug a partir de um nome: minúsculo, sem acento, espaços viram hífen, 2–40 chars. */
export function slugify(name: string): string {
  return name
    .normalize("NFD").replace(/[̀-ͯ]/g, "") // tira acento
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/** Slug válido = 2–40 chars [a-z0-9-], começa/termina alfanumérico, e não é palavra reservada. */
export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug) && !RESERVED_SLUGS.has(slug);
}

/** Motivo da recusa (para a UI), ou null se válido. */
export function slugRejectionReason(slug: string): string | null {
  if (!slug) return "Escolha um link para o portal.";
  if (slug.length < 2) return "O link precisa de pelo menos 2 caracteres.";
  if (!SLUG_RE.test(slug)) return "Use só letras minúsculas, números e hífen (sem espaço ou acento).";
  if (RESERVED_SLUGS.has(slug)) return "Esse link é reservado pelo sistema. Escolha outro.";
  return null;
}

/** URL completa de rede social a partir de @handle ou URL já pronta. Vazio => null. */
export function socialUrl(kind: "instagram" | "facebook", value: string | null | undefined): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  const handle = v.replace(/^@/, "").replace(/^www\./, "");
  return `https://${kind === "instagram" ? "instagram.com" : "facebook.com"}/${handle}`;
}
