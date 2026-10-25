import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { db } from "@/lib/db";
import { UserError, userError } from "@/packages/domain/src";
import { applySyncEvent, type Tx } from "./apply-event";
import { isTransientDbError, rejectionMessage } from "./errors";

/**
 * Escrita pela web vira evento de sync (achado ALTO A1 de 2026-10-23): antes as server actions gravavam
 * direto no Postgres e nenhum desktop recebia o que foi feito na web — e uma OS movida na web fazia o
 * próximo evento do balcão ser rejeitado para sempre, sem o balcão saber por quê.
 *
 * Agora a web monta o MESMO payload que o desktop emitiria e passa pelo MESMO applySyncEvent (regras,
 * guarda de estoque, compare-and-set, auditoria), na mesma transação que grava o SyncEvent APPLIED.
 * O /pull entrega esse evento aos PCs como entrega o de qualquer outro dispositivo.
 *
 * A web é um "dispositivo" por oficina. O id NÃO é UUID de propósito: o login do desktop exige UUID
 * (app/api/v1/auth/login), então nenhum PC consegue se registrar com o id da web e herdar os eventos dela.
 */
export const WEB_DEVICE_PLATFORM = "web";
export const webDeviceId = (organizationId: string) => `web-${organizationId}`;

export type WebEvent = {
  eventType: string;
  entityType: string;
  entityId: string;
  operation: "CREATE" | "UPDATE" | "EVENT";
  payload: Record<string, unknown>;
};
type WebActor = { organizationId: string; userId: string };

export const toCents = (value: number | Prisma.Decimal) => Math.round(Number(value) * 100);
export const toThousandths = (value: number | Prisma.Decimal) => Math.round(Number(value) * 1000);

/** Aplica e registra os eventos dentro de `tx` (quem chama controla a transação). */
export async function recordWebEvents(tx: Tx, actor: WebActor, events: WebEvent[]) {
  const deviceId = webDeviceId(actor.organizationId);
  // ON CONFLICT DO NOTHING: duas ações simultâneas na primeira vez não brigam pela criação
  await tx.device.createMany({ data: [{ id: deviceId, organizationId: actor.organizationId, name: "Sistema web", platform: WEB_DEVICE_PLATFORM, appVersion: "web" }], skipDuplicates: true });
  const createdAt = new Date().toISOString();
  for (const e of events) {
    const id = globalThis.crypto.randomUUID();
    // userId vai no payload porque o desktop grava autoria a partir dele; aqui ele vem da sessão, nunca do formulário
    const payload = { ...e.payload, userId: actor.userId };
    const event = { id, eventType: e.eventType, entityType: e.entityType, entityId: e.entityId, operation: e.operation, payload, createdAt };
    await applySyncEvent(tx, event, { organizationId: actor.organizationId, deviceId, userId: actor.userId });
    await tx.syncEvent.create({
      data: {
        organizationId: actor.organizationId, deviceId, eventId: id, idempotencyKey: `${deviceId}:${id}`, eventType: e.eventType, entityType: e.entityType,
        entityId: e.entityId, operation: e.operation, payload: payload as Prisma.InputJsonValue, status: "APPLIED", createdAt: new Date(createdAt),
      },
    });
  }
}

/**
 * Atalho das server actions: uma transação, todos os eventos ou nenhum. Erro de regra vira mensagem
 * para a tela (userError); erro de infraestrutura vira um pedido de nova tentativa, sem texto do Prisma.
 */
export async function applyWebEvents(actor: WebActor, events: WebEvent[]) {
  try {
    await db.$transaction((tx) => recordWebEvents(tx, actor, events), { maxWait: 5_000, timeout: 10_000 });
  } catch (error) {
    throw webEventError(error);
  }
}

export function webEventError(error: unknown) {
  if (error instanceof UserError) return error;
  if (isTransientDbError(error)) {
    console.error("[web/sync] erro transitório", error);
    return userError("O servidor está ocupado agora. Tente de novo em instantes.");
  }
  if (error instanceof ZodError) return userError("Dados inválidos. Confira os campos e tente de novo.");
  const message = rejectionMessage(error);
  // conflito do handler fala em enum ("conta está PAID"): na web, o que importa é que mudou em outro lugar
  if (message.startsWith("Conflito")) return userError("Este registro foi alterado em outro lugar enquanto você salvava. Recarregue a página e tente de novo.");
  return userError(message);
}
