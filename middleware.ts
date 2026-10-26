import { NextResponse, type NextRequest } from "next/server";

// CORS for the desktop app only (Tauri WebView origins). Browser sessions keep using same-origin cookies.
const allowedOrigins = new Set([
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
  ...(process.env.API_CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
  ...(process.env.NODE_ENV !== "production" ? ["http://localhost:1420"] : []),
]);

// Primeira barreira, barata e por processo (o middleware roda sem banco). Os limites que importam com
// várias instâncias ficam no Postgres (lib/rate-limit-db.ts): login por IP e por conta (lib/session.ts),
// cadastro por IP (app/cadastro/actions.ts) e consulta do portal (app/api/portal/consulta).
const buckets = new Map<string, { count: number; resetAt: number }>();
const MAX_BUCKETS = 5_000;
function rateLimited(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    // Sem poda, cada chave nova (um IP forjado por requisição) ficava retida para sempre: 1M de
    // requisições = 1M de entradas no heap. Varre só quando o mapa cresce, não a cada requisição.
    if (buckets.size > MAX_BUCKETS) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}

/**
 * Chave do rate limit. O PRIMEIRO elemento de X-Forwarded-For é escrito pelo cliente — usar aquilo
 * dava bypass trivial (um XFF novo por requisição zera o contador). O ÚLTIMO elemento é o que o
 * proxy mais próximo anexou, ou seja, o IP que ele realmente viu.
 * ponytail: assume UM proxy confiável na frente (nginx/Vercel). Com dois saltos, pule mais um da
 * direita para a esquerda, ou fixe a contagem de proxies numa variável de ambiente.
 */
function clientIp(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((v) => v.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

export function middleware(request: NextRequest) {
  const origin = request.headers.get("origin");
  const allowed = origin !== null && allowedOrigins.has(origin);
  const headers: Record<string, string> = allowed
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "authorization,content-type",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      }
    : {};

  if (request.method === "OPTIONS") return new NextResponse(null, { status: 204, headers });

  const path = request.nextUrl.pathname;
  // O login web é um Server Action servido como POST /login: ficava fora do matcher, sem limite e sem
  // lockout, com OWNER de senha pública no seed. Só o POST conta — o GET é a própria página de login.
  // /cadastro (self-service) entra na mesma regra: cria conta + sessão, alvo de bot e de enumeração.
  const isWebLogin = path === "/login" || path.startsWith("/login/") || path === "/cadastro" || path.startsWith("/cadastro/");
  if (isWebLogin && request.method !== "POST") return NextResponse.next();

  const ip = clientIp(request);
  // portal e login usam o limite apertado: autenticação fraca, alvo natural de força bruta
  const isLogin = isWebLogin || path.startsWith("/api/v1/auth/") || path.startsWith("/api/portal/");
  if (rateLimited(`${isLogin ? "login" : "api"}:${ip}`, isLogin ? 10 : 300, 60_000)) {
    return NextResponse.json({ error: "Muitas requisições; tente novamente em instantes." }, { status: 429, headers });
  }
  const response = NextResponse.next();
  for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
  return response;
}

export const config = { matcher: ["/api/v1/:path*", "/api/portal/:path*", "/login/:path*", "/cadastro", "/verificar-email"] };
