const randomUUID = () => globalThis.crypto.randomUUID();
import type { OutboxOperation, OutboxStatus, SyncEventType } from "./events";

export type JsonPayload = Record<string, unknown> | unknown[];

export type OutboxEvent = {
  id: string;
  organizationId: string;
  deviceId: string;
  eventType: SyncEventType;
  entityType: string;
  entityId: string;
  operation: OutboxOperation;
  payload: JsonPayload;
  createdAt: string;
  attempts: number;
  lastError: string | null;
  syncedAt: string | null;
  status: OutboxStatus;
  idempotencyKey: string;
};

export type CreateOutboxEventInput = {
  organizationId: string;
  deviceId: string;
  eventType: SyncEventType;
  entityType: string;
  entityId: string;
  operation: OutboxOperation;
  payload: JsonPayload;
  now?: Date;
};

export function makeIdempotencyKey(deviceId: string, eventId: string) {
  return `${deviceId}:${eventId}`;
}

export function createOutboxEvent(input: CreateOutboxEventInput): OutboxEvent {
  const id = randomUUID();

  return {
    id,
    organizationId: input.organizationId,
    deviceId: input.deviceId,
    eventType: input.eventType,
    entityType: input.entityType,
    entityId: input.entityId,
    operation: input.operation,
    payload: input.payload,
    createdAt: (input.now ?? new Date()).toISOString(),
    attempts: 0,
    lastError: null,
    syncedAt: null,
    status: "PENDING",
    idempotencyKey: makeIdempotencyKey(input.deviceId, id),
  };
}
