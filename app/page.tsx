import { AppShell } from "@/components/AppShell";import { db } from "@/lib/db";import { can, requireSession } from "@/lib/session";import { money } from "@/lib/format";
export default async function Dashboard(){const s=await requireSession();const org=s.organizationId;const finance=can(s.role,"finance");
 // valores a receber/pagar só para quem tem "finance": nem consulta para os outros papéis
 const [openOrders,readyOrders,quotes,recv,pay,customers]=await Promise.all([
 db.workOrder.count({where:{organizationId:org,status:{notIn:["DELIVERED","CANCELED"]}}}),db.workOrder.count({where:{organizationId:org,status:"READY"}}),db.quote.count({where:{organizationId:org,status:{in:["DRAFT","SENT"]}}}),
 finance?db.financialAccount.aggregate({where:{organizationId:org,type:"RECEIVABLE",status:"OPEN"},_sum:{amount:true}}):null,finance?db.financialAccount.aggregate({where:{organizationId:org,type:"PAYABLE",status:"OPEN"},_sum:{amount:true}}):null,db.customer.count({where:{organizationId:org,deletedAt:null}})]);
 return <AppShell title="Dashboard"><div className="grid">
 {[["OS em andamento",openOrders],["Motos prontas",readyOrders],["Orçamentos pendentes",quotes],["Clientes",customers]].map(([l,v])=><div className="card metric" key={String(l)}><span className="muted">{l}</span><b>{String(v)}</b></div>)}
 {recv&&pay&&<><div className="card span6"><span className="muted">A receber</span><b style={{fontSize:32,display:"block",marginTop:8}}>{money(recv._sum.amount??0)}</b></div><div className="card span6"><span className="muted">A pagar</span><b style={{fontSize:32,display:"block",marginTop:8}}>{money(pay._sum.amount??0)}</b></div></>}
 <div className="card span12"><h2>Primeiros passos</h2><p className="muted">Cadastre o cliente e a moto, monte o orçamento, aprove para gerar a Ordem de Serviço, acompanhe no Pátio e avise o cliente pelo WhatsApp quando a moto ficar pronta.</p></div>
 </div></AppShell>}