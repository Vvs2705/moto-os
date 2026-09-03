import { headers } from "next/headers";
import { AppShell } from "@/components/AppShell";
import { Field } from "@/components/FormField";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { slugify } from "@/packages/domain/src";
import { updatePortalProfile } from "./actions";

export default async function PortalSettings({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const s = await requireSession();
  const { error, saved } = await searchParams;
  const o = await db.organization.findUniqueOrThrow({ where: { id: s.organizationId } });

  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost"}`;
  const slug = o.slug || slugify(o.name);
  const logoUrl = o.logoPath ? `/api/public/${slug}/logo` : null;

  return <AppShell title="Perfil público / Portal">
    <div className="grid">
      <section className="card span8">
        <h2>Página pública da oficina</h2>
        <p className="muted">O link do portal é <code>{origin}/{slug || "seu-link"}</code></p>
        {o.publicEnabled && o.slug && <p><a href={`/${o.slug}`} target="_blank" rel="noopener noreferrer">Abrir minha página pública</a></p>}
        {error && <p role="alert" className="badge" style={{ background: "#fee", color: "#a00" }}>{error}</p>}
        {saved && <p role="status" className="badge">Perfil salvo.</p>}
        <form action={updatePortalProfile} className="stack">
          <Field label="Link do portal (slug)"><input name="slug" defaultValue={o.slug || ""} placeholder={slugify(o.name)} required /></Field>
          <label className="field" style={{ flexDirection: "row", gap: ".5rem", alignItems: "center" }}>
            <input type="checkbox" name="publicEnabled" defaultChecked={o.publicEnabled} /> Página pública ativa
          </label>
          <Field label="Sobre a oficina"><textarea name="about" defaultValue={o.about || ""} rows={4} /></Field>
          <div className="formgrid">
            <Field label="Telefone"><input name="phone" defaultValue={o.phone || ""} /></Field>
            <Field label="WhatsApp"><input name="whatsapp" defaultValue={o.whatsapp || ""} /></Field>
          </div>
          <Field label="Endereço (como chegar)"><textarea name="address" defaultValue={o.address || ""} rows={2} /></Field>
          <Field label="Link do Google Maps"><input name="mapsUrl" type="url" defaultValue={o.mapsUrl || ""} placeholder="https://maps.app.goo.gl/... (botão Compartilhar do Google Maps ou do Perfil da Empresa)" /></Field>
          <div className="formgrid">
            <Field label="Instagram (@ ou link)"><input name="instagram" defaultValue={o.instagram || ""} placeholder="@suaoficina" /></Field>
            <Field label="Facebook (@ ou link)"><input name="facebook" defaultValue={o.facebook || ""} placeholder="@suaoficina ou link da página" /></Field>
          </div>
          <Field label="Logo (PNG, JPG, WEBP ou SVG · até 2 MB)">
            <input name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" />
          </Field>
          {logoUrl && <img src={logoUrl} alt="Logo atual da oficina" style={{ maxHeight: 80, maxWidth: "100%" }} />}
          <button>Salvar perfil público</button>
        </form>
      </section>
    </div>
  </AppShell>;
}
