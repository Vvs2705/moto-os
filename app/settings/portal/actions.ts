"use server";
import { userError } from "@/packages/domain/src";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { audit } from "@/lib/audit";
import { slugRejectionReason } from "@/packages/domain/src";
import { saveLogo, isAllowedLogoMime } from "@/lib/org-logo";

const text = (v: FormDataEntryValue | null) => String(v ?? "").trim();
const optional = (v: FormDataEntryValue | null) => text(v) || null;
const back = (msg: string) => redirect(`/settings/portal?error=${encodeURIComponent(msg)}`);
// Link do perfil vira href na página pública: se for URL, só https. "@handle" (Instagram/Facebook) segue aceito.
const httpsOnly = (v: string | null) => !v || !/^http/i.test(v) || /^https:\/\//i.test(v);
const LINKS = [["mapsUrl", "Link do Google Maps"], ["instagram", "Instagram"], ["facebook", "Facebook"]] as const;

/** Campos do perfil público — o que entra no antes/depois da auditoria. */
const PROFILE_FIELDS = { slug: true, publicEnabled: true, about: true, phone: true, whatsapp: true, address: true, mapsUrl: true, instagram: true, facebook: true, logoPath: true } as const;

export async function updatePortalProfile(formData: FormData) {
  const s = await requireSession();
  if (s.role !== "OWNER" && s.role !== "MANAGER") throw userError("Sem permissão para editar o perfil público.");

  const slug = text(formData.get("slug")).toLowerCase();
  const reason = slugRejectionReason(slug);
  if (reason) return back(reason);

  // Unicidade: outro org já usa esse slug?
  const clash = await db.organization.findFirst({ where: { slug, NOT: { id: s.organizationId } }, select: { id: true } });
  if (clash) return back("Esse link já está em uso por outra oficina. Escolha outro.");

  for (const [field, label] of LINKS) {
    if (!httpsOnly(optional(formData.get(field)))) return back(`${label}: o link precisa começar com https:// (http:// não é aceito).`);
  }

  // Logo (opcional): valida tipo e tamanho antes de gravar.
  let logoPath: string | undefined;
  const file = formData.get("logo");
  if (file instanceof File && file.size > 0) {
    if (!isAllowedLogoMime(file.type)) return back("Logo deve ser PNG, JPG, WEBP ou SVG.");
    if (file.size > 2 * 1024 * 1024) return back("Logo excede 2 MB.");
    logoPath = await saveLogo(s.organizationId, file.type, Buffer.from(await file.arrayBuffer()));
  }

  // Histórico: guarda o perfil ANTES da alteração no log de auditoria (nada se perde por cima).
  const before = await db.organization.findUniqueOrThrow({ where: { id: s.organizationId }, select: PROFILE_FIELDS });
  const after = await db.organization.update({
    where: { id: s.organizationId }, // escopo por sessão: nunca edita outro org
    select: PROFILE_FIELDS,
    data: {
      slug,
      publicEnabled: formData.get("publicEnabled") === "on",
      about: optional(formData.get("about")),
      phone: optional(formData.get("phone")),
      whatsapp: optional(formData.get("whatsapp")),
      address: optional(formData.get("address")),
      mapsUrl: optional(formData.get("mapsUrl")),
      instagram: optional(formData.get("instagram")),
      facebook: optional(formData.get("facebook")),
      ...(logoPath ? { logoPath } : {}),
    },
  });
  await audit({ organizationId: s.organizationId, userId: s.userId, action: "organization.portal.update", entity: "Organization", entityId: s.organizationId, before, after });
  revalidatePath("/settings/portal");
  redirect("/settings/portal?saved=1");
}
