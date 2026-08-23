import { WorkOrderStatus } from "@prisma/client";
export const transitions: Record<WorkOrderStatus, WorkOrderStatus[]> = {
  OPEN: ["DIAGNOSIS","CANCELED"], DIAGNOSIS:["QUOTE","CANCELED"], QUOTE:["WAITING_APPROVAL","CANCELED"],
  WAITING_APPROVAL:["APPROVED","CANCELED"], WAITING_PARTS:["APPROVED","CANCELED"], APPROVED:["WAITING_PARTS","IN_PROGRESS","CANCELED"],
  IN_PROGRESS:["PAUSED","QUALITY_CHECK"], PAUSED:["IN_PROGRESS","CANCELED"], QUALITY_CHECK:["IN_PROGRESS","COMPLETED"],
  COMPLETED:["READY"], READY:["DELIVERED"], DELIVERED:[], CANCELED:[]
};
export function canTransition(from: WorkOrderStatus, to: WorkOrderStatus) { return transitions[from]?.includes(to) ?? false; }
