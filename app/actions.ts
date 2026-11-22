"use server";
import { hash } from "bcryptjs";
import { mediaUrl, saveMedia, storedFileName } from "@/lib/media-storage";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { assertWritable } from "@/lib/billing";
import { can, createSession, destroySession, requireSession, assertPermission, createPendingTwoFactor, getPendingTwoFactor, destroyPendingTwoFactor, checkPassword, verifySecondFactor, clientIp } from "@/lib/session";
import { audit } from "@/lib/audit";
import { consumingWorkOrderStatuses } from "@/lib/stock-guard";
import { checklistKeys } from "@/lib/checklist";
import { CLIENTE_ANONIMIZADO } from "@/lib/lgpd";
import { applyWebEvents, toCents, toThousandths, type WebEvent } from "@/lib/sync/web-events";
import { documentError, normalizarDocumento, normalizePlate, plateError, parseBRNumber, passwordRejectionReason, paymentMethodLabels, signedCashAmountCents, statusLabel, UserError, userError } from "@/packages/domain/src";
import { canTransition } from "@/lib/workflow";
import { AccountType, CashMovementType, ItemType, QuoteStatus, WorkOrderStatus, Role } from "@prisma/client";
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

// Escritas operacionais passam pelo sync (lib/sync/web-events.ts): mesmo payload e mesmo handler do app da
// oficina, gravadas como SyncEvent para os PCs receberem pelo pull. A auditoria sai do applySyncEvent.
// Campos do cliente lidos do formulário (cadastro e edição). O endereço não ia no payload: era digitado e perdido.
function customerFields(formData: FormData) {
  return {name:text(formData.get("name")),document:optional(formData.get("document")),phone:optional(formData.get("phone")),whatsapp:optional(formData.get("whatsapp")),email:optional(formData.get("email")),address:optional(formData.get("address")),city:optional(formData.get("city")),notes:optional(formData.get("notes")),marketingConsent:formData.get("marketingConsent")==="on"};
}
// CPF/CNPJ válido e sem repetir na oficina (teste de uso de 2026-11-22: inválido e repetido eram aceitos).
// Compara só os dígitos: o texto gravado pode ter máscara ou não.
async function assertCustomerDocument(organizationId: string, document: string | undefined, exceptId?: string) {
  const problem=documentError(document); if(problem) throw userError(problem);
  const doc=normalizarDocumento(document??""); if(!doc) return;
  const others=await db.customer.findMany({where:{organizationId,deletedAt:null,document:{not:null},...(exceptId?{id:{not:exceptId}}:{})},select:{name:true,document:true}});
  const same=others.find(c=>normalizarDocumento(c.document??"")===doc);
  if(same) throw userError(`Esse documento já está cadastrado para ${same.name}.`);
}
async function assertVehiclePlate(organizationId: string, plate: string | undefined, exceptId?: string) {
  const problem=plateError(plate); if(problem) throw userError(problem);
  if(!plate) return;
  // compara na forma limpa dos dois lados: placa antiga podia estar gravada com hífen ("ABC-1234")
  const others=await db.vehicle.findMany({where:{organizationId,deletedAt:null,plate:{not:null},...(exceptId?{id:{not:exceptId}}:{})},select:{plate:true,brand:true,model:true,customer:{select:{name:true}}}});
  const same=others.find(v=>normalizePlate(v.plate)===plate);
  if(same) throw userError(`A placa ${plate} já está cadastrada (${same.brand} ${same.model} de ${same.customer.name}).`);
}
export async function createCustomer(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"customers");
  const data=customerFields(formData); if(!data.name) throw userError("Nome obrigatório.");
  await assertCustomerDocument(s.organizationId,data.document);
  const id=crypto.randomUUID();
  await applyWebEvents(s,[{eventType:"CustomerCreated",entityType:"Customer",entityId:id,operation:"CREATE",payload:{id,...data}}]);
  revalidatePath("/customers");
}
// Edição pela web: o mesmo CustomerUpdated otimista do PC (versão base; se outro balcão mexeu antes, conflita).
export async function updateCustomer(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"customers");
  const id=text(formData.get("id")); const row=await db.customer.findFirst({where:{id,organizationId:s.organizationId,deletedAt:null}}); if(!row) throw userError("Cliente não encontrado.");
  // cliente anonimizado (LGPD) não volta a receber dado pessoal pela edição
  if(row.name===CLIENTE_ANONIMIZADO) throw userError("Os dados deste cliente foram excluídos e não podem ser editados.");
  const data=customerFields(formData); if(!data.name) throw userError("Nome obrigatório.");
  // só confere o documento se ele mudou: cadastro antigo repetido não pode travar a troca de um telefone
  if(normalizarDocumento(data.document??"")!==normalizarDocumento(row.document??"")) await assertCustomerDocument(s.organizationId,data.document,id);
  const patch={...data,document:data.document??null,phone:data.phone??null,whatsapp:data.whatsapp??null,email:data.email??null,address:data.address??null,city:data.city??null,notes:data.notes??null};
  await applyWebEvents(s,[{eventType:"CustomerUpdated",entityType:"Customer",entityId:id,operation:"UPDATE",payload:{baseVersion:row.syncVersion,resultVersion:row.syncVersion+1,patch}}]);
  revalidatePath("/customers"); redirect("/customers");
}
// Excluir = anonimizar (LGPD art. 18): some o dado pessoal, ficam OS e financeiro sem nome. Irreversível, por isso
// pede a palavra EXCLUIR digitada e a permissão "privacy" (a mesma do PC).
export async function anonymizeCustomer(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"privacy");
  const id=text(formData.get("id"));
  if(text(formData.get("confirm")).toUpperCase()!=="EXCLUIR") throw userError("Para excluir, digite EXCLUIR no campo de confirmação.");
  const row=await db.customer.findFirst({where:{id,organizationId:s.organizationId,deletedAt:null}}); if(!row) throw userError("Cliente não encontrado.");
  await applyWebEvents(s,[{eventType:"CustomerAnonymized",entityType:"Customer",entityId:id,operation:"EVENT",payload:{id}}]);
  revalidatePath("/customers"); redirect("/customers");
}
function vehicleFields(formData: FormData) {
  const plate=normalizePlate(text(formData.get("plate")))||undefined;
  return {brand:text(formData.get("brand")),model:text(formData.get("model")),plate,modelYear:int(formData.get("modelYear"))||undefined,currentKm:int(formData.get("currentKm")),color:optional(formData.get("color")),displacementCc:int(formData.get("displacementCc"))||undefined,notes:optional(formData.get("notes"))};
}
function assertVehicleData(data: ReturnType<typeof vehicleFields>) {
  if(!data.brand||!data.model) throw userError("Marca e modelo são obrigatórios.");
  if(data.currentKm<0) throw userError("Quilometragem inválida.");
  if((data.displacementCc??1)<=0||(data.modelYear??1900)<1900) throw userError("Cilindrada ou ano inválido.");
}
export async function createVehicle(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"vehicles");
  const data={customerId:text(formData.get("customerId")),...vehicleFields(formData)};
  const owner=await db.customer.findFirst({where:{id:data.customerId,organizationId:s.organizationId,deletedAt:null},select:{name:true}});
  if(!owner||owner.name===CLIENTE_ANONIMIZADO) throw userError("Escolha um cliente ativo para a moto.");
  assertVehicleData(data); await assertVehiclePlate(s.organizationId,data.plate);
  const id=crypto.randomUUID();
  await applyWebEvents(s,[{eventType:"VehicleCreated",entityType:"Vehicle",entityId:id,operation:"CREATE",payload:{id,...data}}]);
  revalidatePath("/vehicles");
}
export async function updateVehicle(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"vehicles");
  const id=text(formData.get("id")); const row=await db.vehicle.findFirst({where:{id,organizationId:s.organizationId,deletedAt:null},include:{customer:{select:{name:true}}}}); if(!row) throw userError("Moto não encontrada.");
  // LGPD: moto de cliente com dados excluídos não recebe placa/chassi de volta
  if(row.customer?.name===CLIENTE_ANONIMIZADO) throw userError("Os dados do dono desta moto foram excluídos; ela não pode ser editada.");
  const data=vehicleFields(formData); assertVehicleData(data);
  // placa só é conferida se mudou: placa antiga fora do padrão não impede atualizar o km
  if((data.plate??"")!==normalizePlate(row.plate)) await assertVehiclePlate(s.organizationId,data.plate,id);
  // VehicleUpdated não muda cliente nem cilindrada (o PC também não): só o que se corrige no dia a dia
  const patch={brand:data.brand,model:data.model,plate:data.plate??null,modelYear:data.modelYear??null,color:data.color??null,currentKm:data.currentKm,notes:data.notes??null};
  await applyWebEvents(s,[{eventType:"VehicleUpdated",entityType:"Vehicle",entityId:id,operation:"UPDATE",payload:{baseVersion:row.syncVersion,resultVersion:row.syncVersion+1,patch}}]);
  revalidatePath("/vehicles"); redirect("/vehicles");
}
export async function createProduct(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"inventory");
  const schema=z.object({sku:z.string().min(1),name:z.string().min(1),cost:z.number().nonnegative(),price:z.number().nonnegative(),minStock:z.number().nonnegative()});
  const v=schema.safeParse({sku:text(formData.get("sku")),name:text(formData.get("name")),cost:num(formData.get("cost")),price:num(formData.get("price")),minStock:num(formData.get("minStock"))});
  if(!v.success) throw userError("Preencha código, nome, custo e preço (sem valores negativos).");
  const id=crypto.randomUUID();
  await applyWebEvents(s,[{eventType:"ProductCreated",entityType:"Product",entityId:id,operation:"CREATE",payload:{id,sku:v.data.sku,name:v.data.name,costCents:toCents(v.data.cost),priceCents:toCents(v.data.price),barcode:optional(formData.get("barcode")),category:optional(formData.get("category")),minStockThousandths:toThousandths(v.data.minStock)}}]);
  revalidatePath("/inventory");
}
// Edição da peça (o SKU fica: é a chave que o PC e as notas usam). "Desativar" tira a peça das listas sem
// apagar o histórico de estoque; apagar de vez não existe porque o ledger aponta para ela.
export async function updateProduct(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"inventory");
  const id=text(formData.get("id")); const row=await db.product.findFirst({where:{id,organizationId:s.organizationId}}); if(!row) throw userError("Peça não encontrada.");
  const schema=z.object({name:z.string().min(1),cost:z.number().nonnegative(),price:z.number().nonnegative(),minStock:z.number().nonnegative()});
  const v=schema.safeParse({name:text(formData.get("name")),cost:num(formData.get("cost")),price:num(formData.get("price")),minStock:num(formData.get("minStock"))});
  if(!v.success) throw userError("Preencha nome, custo e preço (sem valores negativos).");
  const patch={name:v.data.name,barcode:optional(formData.get("barcode"))??null,category:optional(formData.get("category"))??null,costCents:toCents(v.data.cost),priceCents:toCents(v.data.price),minStockThousandths:toThousandths(v.data.minStock)};
  await applyWebEvents(s,[{eventType:"ProductUpdated",entityType:"Product",entityId:id,operation:"UPDATE",payload:{baseVersion:row.syncVersion,resultVersion:row.syncVersion+1,patch}}]);
  revalidatePath("/inventory"); redirect("/inventory");
}
export async function deactivateProduct(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"inventory");
  const id=text(formData.get("id")); const row=await db.product.findFirst({where:{id,organizationId:s.organizationId,active:true}}); if(!row) throw userError("Peça não encontrada.");
  await applyWebEvents(s,[{eventType:"ProductUpdated",entityType:"Product",entityId:id,operation:"UPDATE",payload:{baseVersion:row.syncVersion,resultVersion:row.syncVersion+1,patch:{active:false}}}]);
  revalidatePath("/inventory"); redirect("/inventory");
}
export async function addStock(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"inventory");
  const productId=text(formData.get("productId")), quantity=num(formData.get("quantity")), unitCost=num(formData.get("unitCost"));
  if(quantity===0) throw userError("Quantidade inválida.");
  if(unitCost<0) throw userError("Custo inválido.");
  const product=await db.product.findFirst({where:{id:productId,organizationId:s.organizationId}}); if(!product) throw userError("Produto inválido.");
  // ajuste negativo é saída: o handler trava o produto e confere o saldo do ledger (mesma guarda da baixa na OS)
  const id=crypto.randomUUID();
  const events:WebEvent[]=[{eventType:"StockMovementCreated",entityType:"StockMovement",entityId:id,operation:"CREATE",payload:{id,productId,type:quantity>0?"PURCHASE":"ADJUSTMENT",quantityThousandths:toThousandths(quantity),unitCostCents:toCents(unitCost||product.cost),reference:optional(formData.get("reference"))}}];
  // custo novo vale para o produto em todos os PCs: vai como alteração versionada do produto
  if(unitCost>0&&toCents(unitCost)!==toCents(product.cost)) events.push({eventType:"ProductUpdated",entityType:"Product",entityId:productId,operation:"UPDATE",payload:{baseVersion:product.syncVersion,resultVersion:product.syncVersion+1,patch:{costCents:toCents(unitCost)}}});
  await applyWebEvents(s,events);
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
  const items=descriptions.map((description,i)=>({type:(types[i]||"SERVICE") as ItemType,description:description.trim(),quantityThousandths:toThousandths(qtys[i]||1),unitPriceCents:toCents(prices[i]||0),discountCents:0,productId:productIds[i]||undefined})).filter(x=>x.description);
  if(!items.length) throw userError("Inclua ao menos um item.");
  if(items.some(i=>i.quantityThousandths<=0||i.unitPriceCents<0)) throw userError("Quantidade e preço dos itens não podem ser negativos.");
  // mesma conta do desktop (milésimos × centavos, arredondado em centavos): o total vira o valor do recebível
  const totalCents=items.reduce((acc,i)=>acc+Math.round(i.quantityThousandths*i.unitPriceCents/1000),0);
  const org=await db.organization.findUniqueOrThrow({where:{id:s.organizationId}});
  const validUntil=new Date(Date.now()+org.quoteValidityDays*86400000).toISOString();
  const id=crypto.randomUUID(), number=await nextNumber(s.organizationId,"quote");
  await applyWebEvents(s,[{eventType:"QuoteCreated",entityType:"Quote",entityId:id,operation:"CREATE",payload:{id,customerId,vehicleId,number,totalCents,validUntil,notes:optional(formData.get("notes")),items}}]);
  revalidatePath("/quotes"); redirect(`/quotes/${id}`);
}
export async function approveQuote(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"quotes"); const quoteId=text(formData.get("quoteId"));
  const q=await db.quote.findFirst({where:{id:quoteId,organizationId:s.organizationId},include:{items:true,vehicle:true}});
  if(!q||!approvableQuoteStatuses.includes(q.status)) throw userError("Orçamento não pode ser aprovado.");
  const number=await nextNumber(s.organizationId,"order");
  const workOrderId=crypto.randomUUID();
  const reservations=q.items.filter(i=>i.version===q.currentVersion&&i.type===ItemType.PART&&i.productId).map(i=>({id:crypto.randomUUID(),productId:i.productId!,quantityThousandths:toThousandths(i.quantity)}));
  await applyWebEvents(s,[{eventType:"QuoteApproved",entityType:"Quote",entityId:q.id,operation:"EVENT",payload:{
    approvedVersion:q.currentVersion,channel:"INTERNO",approvedAt:new Date().toISOString(),
    workOrder:{id:workOrderId,number,historyId:crypto.randomUUID(),entryKm:q.vehicle.currentKm},
    reservations,receivable:{id:crypto.randomUUID(),amountCents:toCents(q.total)},
  }}]);
  revalidatePath("/quotes"); revalidatePath("/orders"); redirect("/orders");
}

export async function transitionOrder(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"orders"); const id=text(formData.get("id")), to=text(formData.get("to")) as WorkOrderStatus;
  const wo=await db.workOrder.findFirst({where:{id,organizationId:s.organizationId}}); if(!wo) throw userError("OS não encontrada.");
  if(!canTransition(wo.status,to)) throw userError(`Não é possível passar a OS de ${statusLabel(wo.status)} para ${statusLabel(to)}.`);
  // Cancelar OS que já usou peça cancela também a cobrança: peça saiu da prateleira e ninguém paga. Por enquanto só
  // Dono e Gerente fazem isso (achado do Conselho no PR #38; regra a confirmar com o dono).
  if(to==="CANCELED"&&s.role!=="OWNER"&&s.role!=="MANAGER"&&await db.stockMovement.count({where:{organizationId:s.organizationId,workOrderId:id,type:"WORK_ORDER_CONSUMPTION"}})>0) throw userError("Esta OS já usou peças do estoque. Só o dono ou o gerente podem cancelá-la.");
  // compare-and-set no handler: se um PC mexeu na OS nesse meio-tempo, a troca é recusada (não sobrescreve)
  await applyWebEvents(s,[{eventType:"WorkOrderStatusChanged",entityType:"WorkOrder",entityId:id,operation:"EVENT",payload:{from:wo.status,to,historyId:crypto.randomUUID()}}]).catch((e:unknown)=>{
    if(e instanceof UserError&&e.message.startsWith("Conflito")) throw userError("A OS foi alterada em outro lugar enquanto você mexia. Recarregue a página e tente de novo.");
    throw e;
  });
  revalidatePath(`/orders/${id}`); revalidatePath("/orders");
}
export async function saveChecklist(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"orders"); const workOrderId=text(formData.get("workOrderId"));
  const payload=Object.fromEntries(checklistKeys.map(k=>[k,text(formData.get(k))||"NA"]));
  const id=crypto.randomUUID();
  await applyWebEvents(s,[{eventType:"ChecklistCompleted",entityType:"ChecklistEntry",entityId:id,operation:"CREATE",payload:{id,workOrderId,payload,signedName:optional(formData.get("signedName"))}}]);
  revalidatePath(`/orders/${workOrderId}`);
}
export async function consumePart(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"orders"); const workOrderId=text(formData.get("workOrderId")), productId=text(formData.get("productId")), quantity=num(formData.get("quantity"));
  const wo=await db.workOrder.findFirst({where:{id:workOrderId,organizationId:s.organizationId}}), p=await db.product.findFirst({where:{id:productId,organizationId:s.organizationId}});
  if(!wo||!p||quantity<=0) throw userError("Dados inválidos.");
  if(!consumingWorkOrderStatuses.includes(wo.status)) throw userError(`OS em ${statusLabel(wo.status)} não aceita consumo de peça.`);
  // o handler trava o produto (mesmo lock do push), confere o saldo do ledger e libera a reserva do orçamento
  const id=crypto.randomUUID();
  await applyWebEvents(s,[{eventType:"StockMovementCreated",entityType:"StockMovement",entityId:id,operation:"CREATE",payload:{id,productId,workOrderId,type:"WORK_ORDER_CONSUMPTION",quantityThousandths:-toThousandths(quantity),unitCostCents:toCents(p.cost),reference:wo.number}}]);
  revalidatePath(`/orders/${workOrderId}`); revalidatePath("/inventory");
}
export async function createFinancialAccount(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"finance");
  const type=text(formData.get("type")) as AccountType, amount=num(formData.get("amount")), description=text(formData.get("description")), dueDate=text(formData.get("dueDate"));
  if(!Object.values(AccountType).includes(type)||amount<=0||!description) throw userError("Conta inválida.");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw userError("Informe o vencimento.");
  const id=crypto.randomUUID();
  await applyWebEvents(s,[{eventType:"FinancialAccountCreated",entityType:"FinancialAccount",entityId:id,operation:"CREATE",payload:{id,type,description,amountCents:toCents(amount),dueDate,customerId:optional(formData.get("customerId"))}}]);
  revalidatePath("/finance");
}
export async function markAccountPaid(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"finance"); const id=text(formData.get("id"));
  const method=text(formData.get("method"))||"DINHEIRO"; if(method==="FIADO"||!Object.hasOwn(paymentMethodLabels,method)) throw userError("Forma de pagamento inválida.");
  const row=await db.financialAccount.findFirst({where:{id,organizationId:s.organizationId}}); if(!row||row.status!=="OPEN") throw userError("Conta inválida.");
  // baixa = pagamento do valor da conta (antes só marcava PAID, sem Payment: o recebimento no PC era recusado)
  const paymentId=crypto.randomUUID();
  const events:WebEvent[]=[{eventType:"PaymentReceived",entityType:"Payment",entityId:paymentId,operation:"EVENT",payload:{id:paymentId,accountId:id,amountCents:toCents(row.amount),method,receivedAt:new Date().toISOString()}}];
  // Dinheiro passa pela gaveta: com caixa aberto, a baixa em espécie vira movimento do caixa no MESMO lote
  // (antes ficava só no financeiro e o caixa fechava furado ou o operador lançava duas vezes).
  const cash=method==="DINHEIRO"&&can(s.role,"cash")?await db.cashSession.findFirst({where:{organizationId:s.organizationId,closedAt:null}}):null;
  if(cash){
    const movementId=crypto.randomUUID(), receivable=row.type==="RECEIVABLE";
    events.push({eventType:"CashMovementCreated",entityType:"CashMovement",entityId:movementId,operation:"CREATE",payload:{id:movementId,cashSessionId:cash.id,type:receivable?"RECEIPT":"EXPENSE",description:`${receivable?"Recebimento":"Pagamento"}: ${row.description}`.slice(0,200),amountCents:signedCashAmountCents(receivable?"RECEIPT":"EXPENSE",toCents(row.amount))}});
  }
  await applyWebEvents(s,events);
  revalidatePath("/finance"); if(cash) revalidatePath("/cash");
}
export async function openCash(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"cash");
  const openingAmount=num(formData.get("openingAmount")); if(openingAmount<0) throw userError("Saldo inicial inválido.");
  const id=crypto.randomUUID();
  await applyWebEvents(s,[{eventType:"CashOpened",entityType:"CashSession",entityId:id,operation:"CREATE",payload:{id,openingAmountCents:toCents(openingAmount),openedAt:new Date().toISOString()}}]);
  revalidatePath("/cash");
}
export async function cashMovement(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"cash"); const active=await db.cashSession.findFirst({where:{organizationId:s.organizationId,closedAt:null}}); if(!active) throw userError("Abra o caixa primeiro.");
  const type=text(formData.get("type")) as CashMovementType, amount=num(formData.get("amount")), description=text(formData.get("description")); if(!Object.values(CashMovementType).includes(type)||amount===0||!description) throw userError("Movimento inválido.");
  const id=crypto.randomUUID();
  // sentido fixo por tipo: sangria/despesa saem mesmo digitadas sem "-" (só a correção aceita os dois sentidos)
  await applyWebEvents(s,[{eventType:"CashMovementCreated",entityType:"CashMovement",entityId:id,operation:"CREATE",payload:{id,cashSessionId:active.id,type,description,amountCents:signedCashAmountCents(type,toCents(amount))}}]);
  revalidatePath("/cash");
}
export async function closeCash(formData: FormData) {
  const s=await requireSession(); await assertWritable(s.organizationId); assertPermission(s.role,"cash"); const active=await db.cashSession.findFirst({where:{organizationId:s.organizationId,closedAt:null}}); if(!active) throw userError("Sem caixa aberto.");
  const counted=num(formData.get("closingCounted")); if(counted<0) throw userError("Valor contado inválido.");
  await applyWebEvents(s,[{eventType:"CashClosed",entityType:"CashSession",entityId:active.id,operation:"EVENT",payload:{closedAt:new Date().toISOString(),closingCountedCents:toCents(counted)}}]);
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
