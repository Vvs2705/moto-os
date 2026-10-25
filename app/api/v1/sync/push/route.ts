import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ApiAuthError, authenticateDevice } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { assertWritable } from "@/lib/billing";
import { applySyncEvent, syncEventPermission, UnknownEventTypeError } from "@/lib/sync/apply-event";
import { isTransientDbError, rejectionMessage, safeJsonError, TRANSIENT_MESSAGE } from "@/lib/sync/errors";
import { hasPermission, type RoleValue } from "@/packages/domain/src";

const eventSchema = z.object({
  id: z.string().uuid(),
  deviceId: z.string().uuid(),
  organizationId: z.string(),
  eventType: z.string().min(1).max(64),
  entityType: z.string().min(1).max(64),
  entityId: z.string().min(1),
  operation: z.enum(["CREATE", "UPDATE", "DELETE", "EVENT"]),
  payload: z.unknown(),
  createdAt: z.string().datetime(),
  idempotencyKey: z.string().min(1),
});
const bodySchema = z.object({ events: z.array(eventSchema).min(1).max(200) });

type Ack = { id: string; status: "ACK" } | { id: string; status: "REJECTED"; error: string };

// POST /api/v1/sync/push — applies each event exactly once (device_id:event_id) inside its own transaction.
export async function POST(request: Request) {
  try {
    const session = await authenticateDevice(request);
    // Assinatura vencida deixa o app somente leitura, igual à web (402 = o desktop mostra o aviso).
    await assertWritable(session.organizationId).catch((e: unknown) => { throw new ApiAuthError(e instanceof Error ? e.message : "Assinatura inativa.", 402); });
    const { events } = bodySchema.parse(await request.json());
    const acks: Ack[] = [];

    for (const event of events) {
      if (event.deviceId !== session.deviceId || event.organizationId !== session.organizationId || event.idempotencyKey !== `${event.deviceId}:${event.id}`) {
        acks.push({ id: event.id, status: "REJECTED", error: "Evento não pertence a este dispositivo/organização." });
        continue;
      }

      const seen = await db.syncEvent.findUnique({ where: { idempotencyKey: event.idempotencyKey } });
      if (seen) {
        acks.push(seen.status === "APPLIED" ? { id: event.id, status: "ACK" } : { id: event.id, status: "REJECTED", error: seen.error ?? "Evento rejeitado anteriormente." });
        continue;
      }

      // O desktop não tem tela por papel: quem carrega um token de MECHANIC vê o app inteiro. O RBAC do
      // sync é a única barreira real entre o mecânico e o dinheiro da oficina. Vem depois do atalho de
      // idempotência de propósito: evento já aplicado continua recebendo ACK, mesmo se o papel mudou.
      const permission = syncEventPermission(event);
      if (permission && !hasPermission(session.role as RoleValue, permission)) {
        acks.push({ id: event.id, status: "REJECTED", error: `Seu perfil (${session.role}) não tem permissão de "${permission}" para ${event.eventType}.` });
        continue;
      }

      const record = {
        organizationId: session.organizationId, deviceId: session.deviceId, eventId: event.id, idempotencyKey: event.idempotencyKey, eventType: event.eventType,
        entityType: event.entityType, entityId: event.entityId, operation: event.operation, payload: (event.payload ?? null) as Prisma.InputJsonValue, createdAt: new Date(event.createdAt),
      };
      const afterCommit: Array<() => Promise<void>> = [];
      try {
        await db.$transaction(async (tx) => {
          await applySyncEvent(tx, event, { organizationId: session.organizationId, deviceId: session.deviceId, userId: session.userId, afterCommit });
          await tx.syncEvent.create({ data: { ...record, status: "APPLIED" } });
          // Padrão do Prisma (maxWait 2s, timeout 5s) é curto para o Neon free acordando ou para uma linha
          // travada por outro push. Estourar ainda é transitório (P2028 → 503 e o dispositivo reenvia).
        }, { maxWait: 5_000, timeout: 10_000 });
        // Só depois do commit (apagar foto no Blob não volta atrás num rollback). Falha não desfaz o ACK; fica no log.
        for (const fn of afterCommit) await fn().catch((err) => console.error("[sync/push] pós-commit", event.eventType, event.id, err instanceof Error ? err.message : err));
        acks.push({ id: event.id, status: "ACK" });
      } catch (error) {
        // Unique-key race: another request applied it first — idempotent ACK.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && String(error.meta?.target).includes("idempotencyKey")) {
          acks.push({ id: event.id, status: "ACK" });
          continue;
        }
        // Infra (conexão, pool, timeout, deadlock): NADA é gravado e o lote para aqui com 503. O dispositivo
        // devolve tudo a PENDING e reenvia; o que já foi aplicado volta como ACK pelo atalho de idempotência.
        // Gravar REJECTED aqui congelaria um erro passageiro para sempre (achado MÉDIO de 2026-09-03).
        if (isTransientDbError(error)) {
          console.error("[sync/push] erro transitório", event.eventType, event.id, error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "", error);
          return Response.json({ acks, error: TRANSIENT_MESSAGE }, { status: 503 });
        }
        // Só validação (zod) e domínio chegam ao dispositivo; texto cru do Prisma nunca (vaza host/caminho).
        const message = rejectionMessage(error);
        // Servidor mais antigo que o dispositivo: NÃO grava rejeição definitiva. Se gravasse,
        // a retentativa cairia no atalho de idempotência acima e repetiria o erro salvo para
        // sempre — o deploy que adiciona o handler nunca destravaria o dado do cliente.
        if (!(error instanceof UnknownEventTypeError)) {
          await db.syncEvent.create({ data: { ...record, status: "REJECTED", error: message.slice(0, 1000) } }).catch(() => undefined);
        }
        acks.push({ id: event.id, status: "REJECTED", error: message });
      }
    }

    return Response.json({ acks });
  } catch (error) {
    return safeJsonError(error);
  }
}
