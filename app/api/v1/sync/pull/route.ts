import { authenticateDevice } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { filterPullChanges } from "@/lib/sync/apply-event";
import { safeJsonError } from "@/lib/sync/errors";
import type { RoleValue } from "@/packages/domain/src";

// GET /api/v1/sync/pull?cursor=<sequence>&limit=<n>
// Returns APPLIED events from OTHER devices of the same organization after the cursor. The client persists next_cursor
// only after applying every change in the batch.
//
// RBAC de leitura (2026-09-03): o banco local só recebe o que o PAPEL do token pode ver — eventos de dinheiro
// (finance/cash) exigem a permissão; cliente chega sem documento/e-mail/endereço para quem não tem "customers".
// O cursor avança pelo que foi lido no servidor, então evento filtrado não é reentregue se o papel mudar depois.
export async function GET(request: Request) {
  try {
    const session = await authenticateDevice(request);
    const url = new URL(request.url);
    const cursor = Number.parseInt(url.searchParams.get("cursor") ?? "0", 10);
    const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") ?? "200", 10) || 200, 1), 500);
    if (!Number.isFinite(cursor) || cursor < 0) return Response.json({ error: "cursor inválido" }, { status: 400 });

    /**
     * BLOQUEADOR da auditoria de 2026-08-24: `sequence` é autoincrement, alocado no INSERT mas só
     * VISÍVEL no commit — e o push abre uma transação por evento. O dispositivo A pega o 10, o B pega
     * o 11, o B commita primeiro; quem puxasse nesse instante via só o 11, gravava cursor=11 e o
     * evento 10 NUNCA mais era entregue (sem uma linha em sync_conflicts).
     *
     * A marca d'água só entrega o que já esfriou: nenhuma transação aberta há mais de 5s sobrevive
     * ao statement_timeout, então o buraco fecha ao custo de ~5s de latência de replicação.
     * ponytail: o conserto definitivo é ordenar por visibilidade real (pg_current_snapshot()/xmin)
     * em vez de por sequence — isso reescreve cursor, cliente e testes. Enquanto o volume for de
     * uma oficina, 5s de atraso valem mais que a reescrita.
     */
    const watermark = new Date(Date.now() - 5_000);
    const visible = { organizationId: session.organizationId, status: "APPLIED" as const, receivedAt: { lt: watermark } };

    const rows = await db.syncEvent.findMany({
      where: { ...visible, sequence: { gt: cursor }, deviceId: { not: session.deviceId } },
      orderBy: { sequence: "asc" },
      take: limit,
    });
    // o mesmo recorte vale aqui: avançar o cursor até o topo GLOBAL pularia o que ainda não esfriou
    const [last] = await db.syncEvent.findMany({ where: visible, orderBy: { sequence: "desc" }, take: 1, select: { sequence: true } });
    // cursor e has_more saem das linhas LIDAS (rows); o filtro por papel só decide o que vai no corpo
    const nextCursor = rows.length > 0 ? rows[rows.length - 1].sequence : Math.max(cursor, last?.sequence ?? cursor);
    const changes = filterPullChanges(session.role as RoleValue, rows);

    return Response.json({
      changes: changes.map((r) => ({ sequence: r.sequence, id: r.eventId, deviceId: r.deviceId, eventType: r.eventType, entityType: r.entityType, entityId: r.entityId, operation: r.operation, payload: r.payload, createdAt: r.createdAt.toISOString() })),
      next_cursor: nextCursor,
      has_more: rows.length === limit,
    });
  } catch (error) {
    return safeJsonError(error);
  }
}
