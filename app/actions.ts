"use server";
import { hash } from "bcryptjs";
import { mediaUrl, saveMedia, storedFileName } from "@/lib/media-storage";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { assertWritable } from "@/lib/billing";
import { createSession, destroySession, requireSession, assertPermission, createPendingTwoFactor, getPendingTwoFactor, destroyPendingTwoFactor, checkPassword, verifySecondFactor, clientIp } from "@/lib/session";
import { audit } from "@/lib/audit";
import { consumingWorkOrderStatuses, lockProducts, stockBalance } from "@/lib/stock-guard";
import { parseBRNumber, passwordRejectionReason, statusLabel, userError } from "@/packages/domain/src";
import { canTransition } from "@/lib/workflow";
import { AccountType, CashMovementType, ItemType, QuoteStatus, StockMovementType, WorkOrderStatus, Role, Prisma } from "@prisma/client";
import { z } from "zod";

const text = (v: FormDataEntryValue | null) => String(v ?? "").trim();
// Número digitado em pt-BR ("1.500" = mil e quinhentos, "1.234,56"). Vazio vale 0; lixo é recusado, nunca gravado.
const eco = (v: FormDataEntryValue | null) => text(v).slice(0, 30); // não devolver entrada gigante no digest/log
const num = (v: FormDataEntryValue | null) => {
  if (!text(v)) return 0;
  const n = parseBRNumber(text(v));
  if (!Number.isFinite(n)) throw userError(`Valor inválido: "${eco(v)}". Use o formato 1.234,56.`);
  return n;
};
const int = (v: FormDataEntryValue | null) => {
  const n = num(v);
  if (!Number.isInteger(n)) throw userError(`Use um número inteiro: "${eco(v)}".`);
  return n;
};
const optional = (v: FormDataEntryValue | null) => text(v) || undefined;
const approvableQuoteStatuses: QuoteStatus[] = [QuoteStatus.DRAFT, QuoteStatus.SENT];

export async function loginAction(formData: FormData) {
  const email = text(formData.get("email")).toLowerCase();
  const password = text(formData.get("password"));
  const ip = clientIp(await headers());
  const user = await db.user.findUnique({ where:{email}, include:{memberships:{orderBy:{id:"asc"}}} });
  const m = user?.memberships[0];
  const ok = await checkPassword(user, password, ip); // sempre roda o bcrypt (sem enumeração por tempo); bloqueio por conta dentro
  if (!user || !m || !ok) {
    if (user && m) void audit({ organizationId:m.organizationId, userId:user.id, action:"auth.login.failed", entity:"User", entityId:user.id, ip }).catch(()=>undefined);
    redirect("/login?error=1");
  }
  if (user.twoFactorEnabled) {
    // senha certa não basta: só o cookie pendente (5 min, sem acesso a nada) até o código do app
    await createPendingTwoFactor({ userId: user.id });
    redirect("/login/2fa");
  }
  void audit({ organizationId:m.organizationId, userId:user.id, action:"auth.login", entity:"User", entityId:user.id, ip }).catch(()=>undefined);
  await createSession({ userId:user.id, organizationId:m.organizationId, role:m.role, name:user.name }, user.sessionVersion);
  redirect("/");
}

/** 2º passo do login: código TOTP (6 dígitos) ou um código de recuperação. Limite de erros no servidor. Só então nasce a sessão. */
export async function verifyTwoFactorAction(formData: FormData) {
  const pending = await getPendingTwoFactor();
  if (!pending) redirect("/login?error=2fa");
  const user = await db.user.findUnique({ where:{id:pending.userId}, include:{memberships:{orderBy:{id:"asc"}}} });
  const m = user?.memberships[0];
  if (!user || !user.active || !user.twoFactorEnabled || !m) { await destroyPendingTwoFactor(); redirect("/login?error=1"); }
  const ip = clientIp(await headers());
  const result = await verifySecondFactor(user, text(formData.get("code")));
  if (result === "invalid" || result === "locked") {
    void audit({ organizationId:m.organizationId, userId:user.id, action:"auth.2fa.failed", entity:"User", entityId:user.id, ip }).catch(()=>undefined);
    if (result === "locked") { await destroyPendingTwoFactor(); redirect("/login?error=2fa_limite"); }
    redirect("/login/2fa?error=1");
  }
  if (result === "recovery") void audit({ organizationId:m.organizationId, userId:user.id, action:"auth.recovery_code.used", entity:"User", entityId:user.id, ip, after:{remaining:user.recoveryCodes.length-1} }).catch(()=>undefined);
  await destroyPendingTwoFactor();
  void audit({ organizationId:m.organizationId, userId:user.id, action:"auth.login", entity:"User", entityId:user.id, ip }).catch(()=>undefined);
  await createSession({ userId:user.id, organizationId:m.organizationId, role:m.role, name:user.name }, user.sessionVersion);
  redirect("/");
}
export async function logoutAction() { await destroySession(); redirect("/login"); }

export async function createCustomer(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"customers");
  const name=text(formData.get("name")); if(!name) throw userError("Nome obrigatório.");
  const row=await db.customer.create({data:{organizationId:s.organizationId,name,document:optional(formData.get("document")),phone:optional(formData.get("phone")),whatsapp:optional(formData.get("whatsapp")),email:optional(formData.get("email")),city:optional(formData.get("city")),notes:optional(formData.get("notes")),marketingConsent:formData.get("marketingConsent")==="on"}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"customer.create",entity:"Customer",entityId:row.id,after:{name:row.name}}).catch(()=>undefined);
  revalidatePath("/customers");
}
export async function createVehicle(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"vehicles");
  const data={customerId:text(formData.get("customerId")),brand:text(formData.get("brand")),model:text(formData.get("model")),plate:optional(formData.get("plate"))?.toUpperCase(),modelYear:int(formData.get("modelYear"))||undefined,currentKm:int(formData.get("currentKm")),color:optional(formData.get("color")),displacementCc:int(formData.get("displacementCc"))||undefined,notes:optional(formData.get("notes"))};
  const owner=await db.customer.findFirst({where:{id:data.customerId,organizationId:s.organizationId}}); if(!owner) throw userError("Cliente inválido.");
  const row=await db.vehicle.create({data:{organizationId:s.organizationId,...data}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"vehicle.create",entity:"Vehicle",entityId:row.id,after:{plate:row.plate,model:row.model}}).catch(()=>undefined);
  revalidatePath("/vehicles");
}
export async function createProduct(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"inventory");
  const schema=z.object({sku:z.string().min(1),name:z.string().min(1),cost:z.number().nonnegative(),price:z.number().nonnegative()});
  const v=schema.parse({sku:text(formData.get("sku")),name:text(formData.get("name")),cost:num(formData.get("cost")),price:num(formData.get("price"))});
  const row=await db.product.create({data:{organizationId:s.organizationId,...v,barcode:optional(formData.get("barcode")),category:optional(formData.get("category")),minStock:num(formData.get("minStock"))}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"product.create",entity:"Product",entityId:row.id,after:{sku:row.sku,name:row.name}}).catch(()=>undefined);
  revalidatePath("/inventory");
}
export async function addStock(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"inventory");
  const productId=text(formData.get("productId")), quantity=num(formData.get("quantity")), unitCost=num(formData.get("unitCost"));
  if(quantity===0) throw userError("Quantidade inválida.");
  const product=await db.product.findFirst({where:{id:productId,organizationId:s.organizationId}}); if(!product) throw userError("Produto inválido.");
  await db.$transaction(async tx=>{
    // ajuste negativo é saída: mesma guarda da baixa na OS (lock por produto + saldo do ledger)
    if(quantity<0){ await lockProducts(tx,s.organizationId,[productId]); if(await stockBalance(tx,s.organizationId,productId)< -quantity) throw userError("Estoque insuficiente para essa saída."); }
    await tx.stockMovement.create({data:{organizationId:s.organizationId,productId,type:quantity>0?StockMovementType.PURCHASE:StockMovementType.ADJUSTMENT,quantity,unitCost:unitCost||product.cost,reference:optional(formData.get("reference")),userId:s.userId}});
    if(unitCost>0) await tx.product.update({where:{id:productId},data:{cost:unitCost}});
  });
  void audit({organizationId:s.organizationId,userId:s.userId,action:"stock.movement",entity:"Product",entityId:productId,after:{quantity,unitCost}}).catch(()=>undefined);
  revalidatePath("/inventory");
}
async function nextNumber(orgId:string, kind:"quote"|"order") {
  const year=new Date().getUTCFullYear();
  const count=kind==="quote"?await db.quote.count({where:{organizationId:orgId,createdAt:{gte:new Date(`${year}-01-01T00:00:00Z`)}}}):await db.workOrder.count({where:{organizationId:orgId,createdAt:{gte:new Date(`${year}-01-01T00:00:00Z`)}}});
  return `${kind==="quote"?"ORC":"OS"}-${year}-${String(count+1).padStart(6,"0")}`;
}
export async function createQuote(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"quotes");
  const customerId=text(formData.get("customerId")), vehicleId=text(formData.get("vehicleId"));
  const customer=await db.customer.findFirst({where:{id:customerId,organizationId:s.organizationId}});
  const vehicle=await db.vehicle.findFirst({where:{id:vehicleId,customerId,organizationId:s.organizationId}});
  if(!customer||!vehicle) throw userError("Cliente/moto inválido.");
  const types=formData.getAll("itemType").map(String), descriptions=formData.getAll("description").map(String), qtys=formData.getAll("quantity").map(x=>num(x)), prices=formData.getAll("unitPrice").map(x=>num(x)), productIds=formData.getAll("productId").map(String);
  const items=descriptions.map((description,i)=>({type:(types[i]||"SERVICE") as ItemType,description:description.trim(),quantity:qtys[i]||1,unitPrice:prices[i]||0,productId:productIds[i]||undefined})).filter(x=>x.description);
  if(!items.length) throw userError("Inclua ao menos um item.");
  let total=0;
  for (const item of items) total += item.quantity*item.unitPrice;
  const org=await db.organization.findUniqueOrThrow({where:{id:s.organizationId}});
  const validUntil=new Date(Date.now()+org.quoteValidityDays*86400000);
  const number=await nextNumber(s.organizationId,"quote");
  const row=await db.$transaction(async tx=>{
    const q=await tx.quote.create({data:{organizationId:s.organizationId,customerId,vehicleId,number,validUntil,notes:optional(formData.get("notes")),total}});
    for(const item of items){
      let unitCost=0;
      if(item.productId){
        const p=await tx.product.findFirst({where:{id:item.productId,organizationId:s.organizationId}}); if(!p) throw userError("Produto inválido."); unitCost=Number(p.cost);
      }
      await tx.quoteItem.create({data:{quoteId:q.id,version:1,type:item.type,description:item.description,quantity:item.quantity,unitPrice:item.unitPrice,unitCost,productId:item.productId}});
    }
    return q;
  });
  void audit({organizationId:s.organizationId,userId:s.userId,action:"quote.create",entity:"Quote",entityId:row.id,after:{number,total}}).catch(()=>undefined);
  revalidatePath("/quotes"); redirect(`/quotes/${row.id}`);
}
export async function approveQuote(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"quotes"); const quoteId=text(formData.get("quoteId"));
  const q=await db.quote.findFirst({where:{id:quoteId,organizationId:s.organizationId},include:{items:true}});
  if(!q||!approvableQuoteStatuses.includes(q.status)) throw userError("Orçamento não pode ser aprovado.");
  const number=await nextNumber(s.organizationId,"order");
  await db.$transaction(async tx=>{
    await tx.quote.update({where:{id:q.id},data:{status:QuoteStatus.APPROVED,approvedVersion:q.currentVersion,approvedAt:new Date(),approvalChannel:"INTERNO"}});
    const wo=await tx.workOrder.create({data:{organizationId:s.organizationId,customerId:q.customerId,vehicleId:q.vehicleId,quoteId:q.id,number,status:WorkOrderStatus.APPROVED,entryKm:await currentKm(tx,q.vehicleId),total:q.total,items:{create:q.items.filter(i=>i.version===q.currentVersion).map(i=>({type:i.type,description:i.description,productId:i.productId,quantity:i.quantity,unitPrice:i.unitPrice,unitCost:i.unitCost}))},statusHistory:{create:{toStatus:WorkOrderStatus.APPROVED,userId:s.userId,note:"OS criada a partir de orçamento aprovado"}}}});
    for(const i of q.items.filter(i=>i.version===q.currentVersion&&i.type===ItemType.PART&&i.productId)){
      await tx.stockReservation.create({data:{organizationId:s.organizationId,productId:i.productId!,quoteId:q.id,quantity:i.quantity}});
    }
    await tx.financialAccount.create({data:{organizationId:s.organizationId,customerId:q.customerId,type:AccountType.RECEIVABLE,description:`${number}`,amount:q.total,dueDate:new Date(),originType:"WORK_ORDER",originId:wo.id}});
  });
  void audit({organizationId:s.organizationId,userId:s.userId,action:"quote.approve",entity:"Quote",entityId:q.id,after:{approvedVersion:q.currentVersion}}).catch(()=>undefined);
  revalidatePath("/quotes"); revalidatePath("/orders"); redirect("/orders");
}
async function currentKm(tx: Prisma.TransactionClient, vehicleId:string){ const v=await tx.vehicle.findUnique({where:{id:vehicleId}}); return v?.currentKm??0; }

export async function transitionOrder(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"orders"); const id=text(formData.get("id")), to=text(formData.get("to")) as WorkOrderStatus;
  const wo=await db.workOrder.findFirst({where:{id,organizationId:s.organizationId}}); if(!wo) throw userError("OS não encontrada.");
  if(!canTransition(wo.status,to)) throw userError(`Não é possível passar a OS de ${statusLabel(wo.status)} para ${statusLabel(to)}.`);
  await db.$transaction([
    db.workOrder.update({where:{id},data:{status:to,completedAt:to===WorkOrderStatus.COMPLETED?new Date():wo.completedAt,deliveredAt:to===WorkOrderStatus.DELIVERED?new Date():wo.deliveredAt}}),
    db.workOrderStatusHistory.create({data:{workOrderId:id,fromStatus:wo.status,toStatus:to,userId:s.userId}})
  ]);
  void audit({organizationId:s.organizationId,userId:s.userId,action:"work_order.transition",entity:"WorkOrder",entityId:id,before:{status:wo.status},after:{status:to}}).catch(()=>undefined);
  revalidatePath(`/orders/${id}`); revalidatePath("/orders");
}
export async function saveChecklist(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"orders"); const workOrderId=text(formData.get("workOrderId"));
  const wo=await db.workOrder.findFirst({where:{id:workOrderId,organizationId:s.organizationId}}); if(!wo) throw userError("OS inválida.");
  const keys=["combustivel","quilometragem","chave","retrovisores","manetes","carenagem","banco","farol","setas","lanterna","pneus","rodas","escapamento","placa","riscos","trincas"];
  const payload=Object.fromEntries(keys.map(k=>[k,text(formData.get(k))||"NA"]));
  await db.checklistEntry.create({data:{organizationId:s.organizationId,workOrderId,userId:s.userId,payload,signedName:optional(formData.get("signedName"))}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"checklist.create",entity:"WorkOrder",entityId:workOrderId}).catch(()=>undefined);
  revalidatePath(`/orders/${workOrderId}`);
}
export async function consumePart(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"orders"); const workOrderId=text(formData.get("workOrderId")), productId=text(formData.get("productId")), quantity=num(formData.get("quantity"));
  const wo=await db.workOrder.findFirst({where:{id:workOrderId,organizationId:s.organizationId}}), p=await db.product.findFirst({where:{id:productId,organizationId:s.organizationId}});
  if(!wo||!p||quantity<=0) throw userError("Dados inválidos.");
  if(!consumingWorkOrderStatuses.includes(wo.status)) throw userError(`OS em ${statusLabel(wo.status)} não aceita consumo de peça.`);
  await db.$transaction(async tx=>{
    // O saldo era somado FORA da transação e sem lock: duas baixas da última peça passavam juntas e o
    // estoque ficava negativo. Agora trava o produto (mesmo lock do push do sync) e soma o ledger dentro da tx.
    await lockProducts(tx,s.organizationId,[productId]);
    if(await stockBalance(tx,s.organizationId,productId)<quantity) throw userError("Estoque insuficiente.");
    await tx.stockMovement.create({data:{organizationId:s.organizationId,productId,workOrderId,type:StockMovementType.WORK_ORDER_CONSUMPTION,quantity:-quantity,unitCost:p.cost,userId:s.userId,reference:wo.number}});
    if(wo.quoteId) {
      const res=await tx.stockReservation.findFirst({where:{organizationId:s.organizationId,quoteId:wo.quoteId,productId,active:true}});
      if(res) await tx.stockReservation.update({where:{id:res.id},data:{active:false,releasedAt:new Date()}});
    }
  });
  void audit({organizationId:s.organizationId,userId:s.userId,action:"stock.consume",entity:"WorkOrder",entityId:workOrderId,after:{productId,quantity}}).catch(()=>undefined);
  revalidatePath(`/orders/${workOrderId}`); revalidatePath("/inventory");
}
export async function createFinancialAccount(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"finance");
  const type=text(formData.get("type")) as AccountType, amount=num(formData.get("amount")); if(!Object.values(AccountType).includes(type)||amount<=0) throw userError("Conta inválida.");
  const row=await db.financialAccount.create({data:{organizationId:s.organizationId,type,description:text(formData.get("description")),amount,dueDate:new Date(text(formData.get("dueDate"))+"T12:00:00Z"),customerId:optional(formData.get("customerId"))}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"finance.account.create",entity:"FinancialAccount",entityId:row.id,after:{type,amount}}).catch(()=>undefined);
  revalidatePath("/finance");
}
export async function markAccountPaid(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"finance"); const id=text(formData.get("id"));
  const row=await db.financialAccount.findFirst({where:{id,organizationId:s.organizationId}}); if(!row||row.status!=="OPEN") throw userError("Conta inválida.");
  await db.financialAccount.update({where:{id},data:{status:"PAID",paidAt:new Date()}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"finance.account.paid",entity:"FinancialAccount",entityId:id}).catch(()=>undefined);
  revalidatePath("/finance");
}
export async function openCash(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"cash");
  const active=await db.cashSession.findFirst({where:{organizationId:s.organizationId,closedAt:null}}); if(active) throw userError("Já existe caixa aberto.");
  const row=await db.cashSession.create({data:{organizationId:s.organizationId,openedById:s.userId,openingAmount:num(formData.get("openingAmount"))}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"cash.open",entity:"CashSession",entityId:row.id}).catch(()=>undefined);
  revalidatePath("/cash");
}
export async function cashMovement(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"cash"); const active=await db.cashSession.findFirst({where:{organizationId:s.organizationId,closedAt:null}}); if(!active) throw userError("Abra o caixa primeiro.");
  const type=text(formData.get("type")) as CashMovementType, amount=num(formData.get("amount")); if(!Object.values(CashMovementType).includes(type)||amount===0) throw userError("Movimento inválido.");
  await db.cashMovement.create({data:{cashSessionId:active.id,type,description:text(formData.get("description")),amount,userId:s.userId}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"cash.movement",entity:"CashSession",entityId:active.id,after:{type,amount}}).catch(()=>undefined);
  revalidatePath("/cash");
}
export async function closeCash(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"cash"); const active=await db.cashSession.findFirst({where:{organizationId:s.organizationId,closedAt:null}}); if(!active) throw userError("Sem caixa aberto.");
  await db.cashSession.update({where:{id:active.id},data:{closedAt:new Date(),closedById:s.userId,closingCounted:num(formData.get("closingCounted"))}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"cash.close",entity:"CashSession",entityId:active.id}).catch(()=>undefined);
  revalidatePath("/cash");
}

export async function createOrganizationUser(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); if(s.role!=="OWNER") throw userError("Somente o proprietário pode gerenciar usuários.");
  const email=text(formData.get("email")).toLowerCase(), name=text(formData.get("name")), password=text(formData.get("password")), role=text(formData.get("role")) as Role;
  if(!email||!name||!Object.values(Role).includes(role)) throw userError("Dados de usuário inválidos.");
  const reason=passwordRejectionReason(password); if(reason) throw userError(reason);
  // e-mail de outra oficina não é anexado a esta sem consentimento (só quem já é membro pode ter o papel alterado)
  const existing=await db.user.findUnique({where:{email},include:{memberships:{where:{organizationId:s.organizationId}}}});
  if(existing&&existing.memberships.length===0) throw userError("Esse e-mail já está em uso em outra conta.");
  const user=existing ?? await db.user.create({data:{name,email,passwordHash:await hash(password,12)}});
  await db.organizationUser.upsert({where:{organizationId_userId:{organizationId:s.organizationId,userId:user.id}},update:{role},create:{organizationId:s.organizationId,userId:user.id,role}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"user.membership.upsert",entity:"User",entityId:user.id,after:{email,role}}).catch(()=>undefined);
  revalidatePath("/settings/users");
}
export async function updateOrganization(formData: FormData) {
  const s=await requireSession(); if(s.role!=="OWNER") throw userError("Somente o proprietário pode alterar a empresa.");
  const before=await db.organization.findUniqueOrThrow({where:{id:s.organizationId}});
  const after=await db.organization.update({where:{id:s.organizationId},data:{name:text(formData.get("name")),legalName:optional(formData.get("legalName")),taxId:optional(formData.get("taxId")),phone:optional(formData.get("phone")),whatsapp:optional(formData.get("whatsapp")),address:optional(formData.get("address")),quoteValidityDays:int(formData.get("quoteValidityDays"))||7}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"organization.update",entity:"Organization",entityId:s.organizationId,before:{name:before.name},after:{name:after.name}}).catch(()=>undefined);
  revalidatePath("/settings");
}
export async function uploadWorkOrderPhoto(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"orders");
  const workOrderId=text(formData.get("workOrderId")), category=text(formData.get("category"))||"EXECUCAO";
  const wo=await db.workOrder.findFirst({where:{id:workOrderId,organizationId:s.organizationId}}); if(!wo) throw userError("OS inválida.");
  const file=formData.get("photo"); if(!(file instanceof File)||file.size===0) throw userError("Selecione uma foto.");
  if(file.size>6*1024*1024) throw userError("Foto excede 6 MB.");
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)) throw userError("Formato não permitido.");
  const ext=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg";
  const mediaId=crypto.randomUUID();
  await saveMedia(s.organizationId,storedFileName(mediaId,ext),Buffer.from(await file.arrayBuffer()),file.type);
  const media=await db.media.create({data:{id:mediaId,organizationId:s.organizationId,entityType:"WORK_ORDER",entityId:workOrderId,category,url:mediaUrl(mediaId),mimeType:file.type,originalName:file.name,sizeBytes:file.size,visibleToCustomer:formData.get("visibleToCustomer")==="on",uploadedById:s.userId}});
  void audit({organizationId:s.organizationId,userId:s.userId,action:"media.upload",entity:"WorkOrder",entityId:workOrderId,after:{mediaId:media.id,category}}).catch(()=>undefined);
  revalidatePath(`/orders/${workOrderId}`);
}
