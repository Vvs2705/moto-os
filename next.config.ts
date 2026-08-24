import type { NextConfig } from "next";

/**
 * O cliente digita CPF + número da OS no portal pelo celular, muitas vezes só com o domínio na barra.
 * Sem HSTS, a primeira requisição sai em HTTP limpo e o CPF viaja em texto claro na rede da esquina.
 * ponytail: dois cabeçalhos, não uma política de CSP inteira — CSP entra junto com o inventário de
 * scripts da página, que hoje não existe.
 */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  experimental: { serverActions: { bodySizeLimit: "8mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};
export default nextConfig;
