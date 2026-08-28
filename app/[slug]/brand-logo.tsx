"use client";

import { useState } from "react";

/**
 * Logo da oficina com fallback. Se não há logoPath, ou a imagem falha (arquivo sumiu / 404),
 * mostra o monograma com as iniciais. `/api/public/<slug>/logo` é a rota pública da outra raia.
 */
export function BrandLogo({ slug, name, hasLogo }: { slug: string; name: string; hasLogo: boolean }) {
  const [broken, setBroken] = useState(false);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "CM";

  if (!hasLogo || broken) {
    return <div className="lp-mono" aria-hidden="true">{initials}</div>;
  }
  return (
    <img
      className="lp-logo"
      src={`/api/public/${encodeURIComponent(slug)}/logo`}
      alt={`Logo ${name}`}
      width={96}
      height={96}
      onError={() => setBroken(true)}
    />
  );
}
