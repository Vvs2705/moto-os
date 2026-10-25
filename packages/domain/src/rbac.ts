export const roles = ["OWNER", "MANAGER", "ATTENDANT", "MECHANIC", "STOCK", "FINANCE", "ACCOUNTANT"] as const;
export const permissions = ["customers", "vehicles", "quotes", "orders", "inventory", "finance", "cash", "reports", "audit", "privacy"] as const;

export type RoleValue = (typeof roles)[number];
export type PermissionValue = (typeof permissions)[number];

const rolePermissions: Record<RoleValue, Array<PermissionValue | "*">> = {
  OWNER: ["*"],
  // privacy = anonimizar cliente a pedido (LGPD): irreversível, só dono e gerente.
  MANAGER: ["customers", "vehicles", "quotes", "orders", "inventory", "finance", "cash", "reports", "audit", "privacy"],
  ATTENDANT: ["customers", "vehicles", "quotes", "orders"],
  MECHANIC: ["orders"],
  STOCK: ["inventory"],
  FINANCE: ["finance", "cash", "reports"],
  ACCOUNTANT: ["finance", "reports", "audit"],
};

export function hasPermission(role: RoleValue, permission: PermissionValue) {
  const allowed = rolePermissions[role];
  return allowed.includes("*") || allowed.includes(permission);
}
