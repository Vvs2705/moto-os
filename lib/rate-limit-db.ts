import { db } from "./db";

/**
 * Limite de requisições compartilhado entre instâncias (tabela RateLimit no Postgres). O `Map` do
 * middleware é por processo: com mais de uma instância do Cloud Run, rajadas paralelas cairiam em instâncias diferentes e passariam.
 * Uma instrução atômica (INSERT ... ON CONFLICT) conta e renova a janela sem corrida.
 * Devolve true = permitido.
 * ponytail: fail-open — banco fora não derruba a rota; o limite por IP do middleware segue de pé.
 */
export async function hitRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  try {
    const rows = await db.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimit" (key, count, "resetAt")
      VALUES (${key}, 1, now() + ${windowSeconds} * interval '1 second')
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN "RateLimit"."resetAt" < now() THEN 1 ELSE "RateLimit".count + 1 END,
        "resetAt" = CASE WHEN "RateLimit"."resetAt" < now() THEN now() + ${windowSeconds} * interval '1 second' ELSE "RateLimit"."resetAt" END
      RETURNING count`;
    return (rows[0]?.count ?? 0) <= limit;
  } catch {
    return true;
  }
}
