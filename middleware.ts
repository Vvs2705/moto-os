import { NextResponse, type NextRequest } from "next/server";

// CORS for the desktop app only (Tauri WebView origins). Browser sessions keep using same-origin cookies.
const allowedOrigins = new Set([
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
  ...(process.env.API_CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
  ...(process.env.NODE_ENV !== "production" ? ["http://localhost:1420"] : []),
]);

// ponytail: in-memory per-instance rate limit; move to Redis/edge KV when running more than one instance.
const buckets = new Map<string, { count: number; resetAt: number }>();
function rateLimited(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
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

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  // portal e login usam o limite apertado: autenticação fraca, alvo natural de força bruta
  const isLogin = request.nextUrl.pathname.startsWith("/api/v1/auth/") || request.nextUrl.pathname.startsWith("/api/portal/");
  if (rateLimited(`${isLogin ? "login" : "api"}:${ip}`, isLogin ? 10 : 300, 60_000)) {
    return NextResponse.json({ error: "Muitas requisições; tente novamente em instantes." }, { status: 429, headers });
  }
  const response = NextResponse.next();
  for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
  return response;
}

export const config = { matcher: ["/api/v1/:path*", "/api/portal/:path*"] };
