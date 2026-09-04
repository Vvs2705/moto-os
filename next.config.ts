import type { NextConfig } from "next";

/**
 * O cliente digita CPF + número da OS no portal pelo celular, muitas vezes só com o domínio na barra.
 * Sem HSTS, a primeira requisição sai em HTTP limpo e o CPF viaja em texto claro na rede da esquina.
 * ponytail: cabeçalhos pontuais, não uma CSP de script inteira — essa entra junto com o inventário de
 * scripts da página, que hoje não existe. `frame-ancestors` + X-Frame-Options são só anti-clickjacking.
 */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "8mb" } },
  poweredByHeader: false,
  // o app não usa next/image: desliga /_next/image, único caminho até o sharp vulnerável do npm audit.
  images: { unoptimized: true },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};
export default nextConfig;
