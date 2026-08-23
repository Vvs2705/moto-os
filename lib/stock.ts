import { db } from "./db";
export async function stockSnapshot(organizationId: string) {
  const products = await db.product.findMany({ where: { organizationId, active: true }, orderBy: { name: "asc" }});
  const movements = await db.stockMovement.groupBy({ by:["productId"], where:{organizationId}, _sum:{quantity:true} });
  const reservations = await db.stockReservation.groupBy({ by:["productId"], where:{organizationId,active:true}, _sum:{quantity:true} });
  const m = new Map(movements.map(x=>[x.productId, Number(x._sum.quantity ?? 0)]));
  const r = new Map(reservations.map(x=>[x.productId, Number(x._sum.quantity ?? 0)]));
  return products.map(p=>({ ...p, stock: m.get(p.id) ?? 0, reserved:r.get(p.id) ?? 0, available:(m.get(p.id)??0)-(r.get(p.id)??0) }));
}
