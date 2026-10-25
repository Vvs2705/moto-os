export const syncEventTypes = [
  "CustomerCreated",
  "CustomerUpdated",
  "CustomerAnonymized",
  "VehicleCreated",
  "VehicleUpdated",
  "ProductCreated",
  "ProductUpdated",
  "ChecklistCompleted",
  "QuoteCreated",
  "QuoteVersionCreated",
  "QuoteApproved",
  "QuoteRejected",
  "WorkOrderCreated",
  "WorkOrderStatusChanged",
  "WorkOrderReopened",
  "WorkOrderNotesUpdated",
  "StockReserved",
  "StockMovementCreated",
  "PartSaleCreated",
  "FinancialAccountCreated",
  "PaymentReceived",
  "PaymentReversed",
  "CashOpened",
  "CashMovementCreated",
  "CashClosed",
  "AuditEventCreated",
  "FileQueued",
] as const;

export type SyncEventType = (typeof syncEventTypes)[number];

export const outboxOperations = ["CREATE", "UPDATE", "DELETE", "EVENT"] as const;
export type OutboxOperation = (typeof outboxOperations)[number];

export const outboxStatuses = ["PENDING", "SYNCING", "SYNCED", "ERROR"] as const;
export type OutboxStatus = (typeof outboxStatuses)[number];

// Tipos de arquivo que o sync aceita (FileQueued.mimeType e o upload). Servidor confere os magic bytes;
// o desktop deve recusar na origem o que não estiver aqui (HEIC saiu: não abre no navegador e não é conferível).
export const mediaMimeTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type MediaMimeType = (typeof mediaMimeTypes)[number];
