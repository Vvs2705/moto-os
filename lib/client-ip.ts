/**
 * IP do cliente para rate limit e auditoria. O PRIMEIRO elemento de X-Forwarded-For é escrito pelo cliente
 * (um XFF novo por requisição zerava qualquer contador); cada proxy confiável ANEXA um salto à direita.
 * Com TRUSTED_PROXY_HOPS=1 (padrão: só o Google Frontend do Cloud Run, ou a borda da Vercel) vale o último
 * elemento. Com o Worker da Cloudflare na frente do Cloud Run o último é o IP da Cloudflare, igual para
 * todos os clientes — os baldes por IP virariam um balde único e qualquer um travaria login e cadastro de
 * todas as oficinas. Aí TRUSTED_PROXY_HOPS=2 (ver docs/DEPLOY.md).
 * ponytail: quem chama o run.app direto, pulando o Worker, ainda consegue forjar o penúltimo salto.
 * Sem dependência de Node: roda também no middleware.
 */
export function clientIpFromHeaders(h: Headers): string | undefined {
  const hops = (h.get("x-forwarded-for") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const trusted = Math.max(1, Math.floor(Number(process.env.TRUSTED_PROXY_HOPS)) || 1);
  if (hops.length > 0) return hops[Math.max(0, hops.length - trusted)];
  return h.get("x-real-ip")?.trim() || undefined;
}
