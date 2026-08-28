import { db } from "@/lib/db";
import { readLogo, logoMimeForPath } from "@/lib/org-logo";

/**
 * GET /api/public/:slug/logo — serve a LOGO pública da oficina (sem auth).
 * Só entrega se o portal estiver publicado (publicEnabled) e houver logo.
 */
export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const org = await db.organization.findFirst({
    where: { slug, publicEnabled: true },
    select: { logoPath: true },
  });
  if (!org?.logoPath) return new Response("Not found", { status: 404 });

  const bytes = await readLogo(org.logoPath);
  if (!bytes) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": logoMimeForPath(org.logoPath),
      "content-length": String(bytes.byteLength),
      "cache-control": "public, max-age=300",
      // ponytail: SVG pode conter script — sandbox neutraliza se aberto direto na URL
      "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
