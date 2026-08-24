export const workOrderStatuses = [
  "OPEN",
  "DIAGNOSIS",
  "QUOTE",
  "WAITING_APPROVAL",
  "WAITING_PARTS",
  "APPROVED",
  "IN_PROGRESS",
  "PAUSED",
  "QUALITY_CHECK",
  "COMPLETED",
  "READY",
  "DELIVERED",
  "CANCELED",
] as const;

export type WorkOrderStatusValue = (typeof workOrderStatuses)[number];

export const workOrderTransitions: Record<WorkOrderStatusValue, WorkOrderStatusValue[]> = {
  OPEN: ["DIAGNOSIS", "CANCELED"],
  DIAGNOSIS: ["QUOTE", "CANCELED"],
  QUOTE: ["WAITING_APPROVAL", "CANCELED"],
  WAITING_APPROVAL: ["APPROVED", "CANCELED"],
  WAITING_PARTS: ["APPROVED", "CANCELED"],
  APPROVED: ["WAITING_PARTS", "IN_PROGRESS", "CANCELED"],
  IN_PROGRESS: ["PAUSED", "QUALITY_CHECK"],
  PAUSED: ["IN_PROGRESS", "CANCELED"],
  QUALITY_CHECK: ["IN_PROGRESS", "COMPLETED"],
  COMPLETED: ["READY"],
  READY: ["DELIVERED"],
  DELIVERED: [],
  CANCELED: [],
};

export function canTransitionWorkOrder(from: WorkOrderStatusValue, to: WorkOrderStatusValue) {
  return workOrderTransitions[from].includes(to);
}

export function assertWorkOrderTransition(from: WorkOrderStatusValue, to: WorkOrderStatusValue) {
  if (!canTransitionWorkOrder(from, to)) {
    throw new Error(`Invalid work order transition: ${from} -> ${to}`);
  }
}

// Rule 9/5 of the product spec: a finished work order can only change through an explicit,
// logged reopen (never a silent edit). Reopen always lands back in IN_PROGRESS.
export const reopenableWorkOrderStatuses: WorkOrderStatusValue[] = ["COMPLETED", "READY", "DELIVERED"];

export function assertWorkOrderReopen(from: WorkOrderStatusValue, reason: string) {
  if (!reopenableWorkOrderStatuses.includes(from)) {
    throw new Error(`Apenas OS finalizada (COMPLETED/READY/DELIVERED) pode ser reaberta; atual: ${from}. OS não finalizada usa transição normal.`);
  }
  if (reason.trim().length < 5) {
    throw new Error("Informe o motivo da reabertura (mínimo 5 caracteres).");
  }
}
