import { db } from "./db";
export async function audit(input: { organizationId:string; userId?:string; action:string; entity:string; entityId?:string; before?:unknown; after?:unknown; ip?:string }) {
  await db.auditLog.create({ data: {
    organizationId: input.organizationId, userId: input.userId, action: input.action, entity: input.entity, entityId: input.entityId,
    before: input.before as never, after: input.after as never, ip: input.ip
  }});
}
