import { isValidSlug, slugify } from "@/packages/domain/src";

/**
 * Slug da oficina gerado do nome. Se já estiver em uso (`taken`), acrescenta -2, -3… até liberar.
 * Nome que não vira slug válido (curto demais, só símbolos, palavra reservada como "API") cai em "oficina".
 */
export async function uniqueOrgSlug(name: string, taken: (slug: string) => Promise<boolean>): Promise<string> {
  const base = slugify(name);
  const root = isValidSlug(base) ? base : "oficina";
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`;
    const candidate = root.slice(0, 40 - suffix.length).replace(/-+$/, "") + suffix;
    if (!(await taken(candidate))) return candidate;
  }
}
