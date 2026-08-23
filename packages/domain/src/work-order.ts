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
