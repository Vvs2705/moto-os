import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { isValidSlug, socialUrl, onlyDigits } from "@/packages/domain/src";
import { landingStyles } from "./landing-styles";
import { BrandLogo } from "./brand-logo";
import { TrackDialog } from "./track-dialog";
import { IcoInstagram, IcoFacebook, IcoWhatsApp, IcoPhone, IcoPin } from "./icons";

/**
 * Landing pública da oficina: moto-os.com/<slug>. Server Component.
 * Só resolve oficina publicada (publicEnabled). slug inválido/reservado → 404 (defesa: as rotas
 * reais são pastas irmãs e já vencem o segmento dinâmico). Mostra a marca da oficina (dado público)
 * e o CTA "Acompanhe sua OS" (a consulta em si mascara a PII do cliente no backend).
 */

type Props = { params: Promise<{ slug: string }> };

async function loadOrg(slug: string) {
  if (!isValidSlug(slug)) return null;
  return db.organization.findFirst({
    where: { slug, publicEnabled: true },
    select: { name: true, about: true, address: true, mapsUrl: true, phone: true, whatsapp: true, instagram: true, facebook: true, logoPath: true },
  });
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const org = await loadOrg(slug);
  if (!org) return { title: "Oficina não encontrada" };
  return {
    title: `${org.name} — Acompanhe sua OS`,
    description: org.about?.slice(0, 160) ?? `Acompanhe o serviço da sua moto na ${org.name}.`,
  };
}

export default async function LandingPage({ params }: Props) {
  const { slug } = await params;
  const org = await loadOrg(slug);
  if (!org) notFound();

  const whatsapp = org.whatsapp ? onlyDigits(org.whatsapp) : null;
  const instagram = socialUrl("instagram", org.instagram);
  const facebook = socialUrl("facebook", org.facebook);
  const mapsHref = org.mapsUrl || (org.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(org.address)}` : null);
  const hasContact = whatsapp || org.phone || instagram || facebook;

  return (
    <div className="lp">
      <style dangerouslySetInnerHTML={{ __html: landingStyles }} />

      <header className="lp-hero">
        <BrandLogo slug={slug} name={org.name} hasLogo={!!org.logoPath} />
        <h1 className="lp-name">{org.name}</h1>
        <p className="lp-tag">Oficina · Acompanhamento de serviço</p>
      </header>

      <main className="lp-main">
        <TrackDialog slug={slug} shopName={org.name} />

        {org.about && (
          <section className="lp-card">
            <h2>Sobre a oficina</h2>
            <p className="lp-about">{org.about}</p>
          </section>
        )}

        {(org.address || mapsHref) && (
          <section className="lp-card">
            <h2>Como chegar</h2>
            {org.address && (mapsHref
              ? <a className="lp-addr lp-addr-link" href={mapsHref} target="_blank" rel="noopener noreferrer" title="Abrir no Google Maps">{org.address}</a>
              : <p className="lp-addr">{org.address}</p>)}
            {mapsHref && (
              <div className="lp-actions">
                <a className="lp-link is-map" href={mapsHref} target="_blank" rel="noopener noreferrer">
                  <span className="lp-ico"><IcoPin /></span> Abrir no Google Maps
                </a>
              </div>
            )}
          </section>
        )}

        {hasContact && (
          <section className="lp-card">
            <h2>Fale com a gente</h2>
            {(whatsapp || org.phone) && (
              <div className="lp-actions">
                {whatsapp && (
                  <a className="lp-link is-wa" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer">
                    <span className="lp-ico"><IcoWhatsApp /></span> WhatsApp
                  </a>
                )}
                {org.phone && (
                  <a className="lp-link" href={`tel:${onlyDigits(org.phone)}`}>
                    <span className="lp-ico"><IcoPhone /></span> {org.phone}
                  </a>
                )}
              </div>
            )}
            {(instagram || facebook) && (
              <div className="lp-social" aria-label="Redes sociais da oficina">
                {instagram && (
                  <a className="lp-soc is-ig" href={instagram} target="_blank" rel="noopener noreferrer" aria-label="Instagram da oficina">
                    <IcoInstagram /><span>Instagram</span>
                  </a>
                )}
                {facebook && (
                  <a className="lp-soc is-fb" href={facebook} target="_blank" rel="noopener noreferrer" aria-label="Facebook da oficina">
                    <IcoFacebook /><span>Facebook</span>
                  </a>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="lp-foot">
        <span>Produzido por <strong>VSTACK Solutions</strong></span>
      </footer>
    </div>
  );
}
