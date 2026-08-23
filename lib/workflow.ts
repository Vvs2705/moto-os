import { WorkOrderStatus } from "@prisma/client";
import { canTransitionWorkOrder, workOrderTransitions } from "@/packages/domain/src";

export const transitions = workOrderTransitions as Record<WorkOrderStatus, WorkOrderStatus[]>;
export function canTransition(from: WorkOrderStatus, to: WorkOrderStatus) {
  return canTransitionWorkOrder(from, to);
}
