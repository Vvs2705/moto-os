import { authenticateDevice, jsonError } from "@/lib/api-auth";
import { db } from "@/lib/db";

// GET /api/v1/sync/pull?cursor=<sequence>&limit=<n>
// Returns APPLIED events from OTHER devices of the same organization after the cursor. The client persists next_cursor
// only after applying every change in the batch.
export async function GET(request: Request) {
  try {
    const session = await authenticateDevice(request);
    const url = new URL(request.url);
    const cursor = Number.parseInt(url.searchParams.get("cursor") ?? "0", 10);
    const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") ?? "200", 10) || 200, 1), 500);
    if (!Number.isFinite(cursor) || cursor < 0) return Response.json({ error: "cursor inválido" }, { status: 400 });

    const rows = await db.syncEvent.findMany({
      where: { organizationId: session.organizationId, status: "APPLIED", sequence: { gt: cursor }, deviceId: { not: session.deviceId } },
      orderBy: { sequence: "asc" },
      take: limit,
    });
    const [last] = await db.syncEvent.findMany({ where: { organizationId: session.organizationId, status: "APPLIED" }, orderBy: { sequence: "desc" }, take: 1, select: { sequence: true } });
    const nextCursor = rows.length > 0 ? rows[rows.length - 1].sequence : Math.max(cursor, last?.sequence ?? cursor);

    return Response.json({
      changes: rows.map((r) => ({ sequence: r.sequence, id: r.eventId, deviceId: r.deviceId, eventType: r.eventType, entityType: r.entityType, entityId: r.entityId, operation: r.operation, payload: r.payload, createdAt: r.createdAt.toISOString() })),
      next_cursor: nextCursor,
      has_more: rows.length === limit,
    });
  } catch (error) {
    return jsonError(error);
  }
}
