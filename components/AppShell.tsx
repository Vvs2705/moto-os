import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { requireSession } from "@/lib/session";
import { hasPermission, roleLabel, type PermissionValue, type RoleValue } from "@/packages/domain/src";
import { getSubscription } from "@/lib/billing";
import { db } from "@/lib/db";
import { reenviarConfirmacaoForm } from "@/app/cadastro/actions";
const items=[["/","Dashboard"],["/yard","Pátio"],["/customers","Clientes"],["/vehicles","Motos"],["/quotes","Orçamentos"],["/orders","Ordens de Serviço"],["/inventory","Estoque / Peças"],["/finance","Financeiro"],["/cash","Caixa"],["/reports","Relatórios"],["/audit","Auditoria"],["/settings","Configurações"]];
// rota → permissão do rbac; rota sem entrada aqui (dashboard, configurações) aparece para todo mundo
const perm:Record<string,PermissionValue>={"/yard":"orders","/customers":"customers","/vehicles":"vehicles","/quotes":"quotes","/orders":"orders","/inventory":"inventory","/finance":"finance","/cash":"cash","/reports":"reports","/audit":"audit"};
export async function AppShell({children,title}:{children:React.ReactNode;title:string}) {
 const s=await requireSession();
 const [sub,me]=await Promise.all([getSubscription(s.organizationId),db.user.findUnique({where:{id:s.userId},select:{emailVerifiedAt:true}})]);
 const visible=items.filter(([href])=>!perm[href]||hasPermission(s.role as RoleValue,perm[href]));
 return <div className="shell"><aside className="sidebar"><div className="brand">Moto-<span>OS</span></div><div className="subtitle">Gestão de oficina</div><nav className="nav">{visible.map(([href,label])=><Link key={href} href={href}>{label}</Link>)}</nav></aside><main className="main"><header className="topbar"><h1>{title}</h1><div className="user"><span>{s.name} · {roleLabel(s.role)}</span><form action={logoutAction}><button className="secondary">Sair</button></form></div></header>{sub.state.effective!=="ACTIVE"&&<div className="badge" role="status" style={{display:"block",margin:"0 0 12px",padding:"10px 14px",background:sub.state.readOnly?"#fee":"#fff7e6",color:"#5a3a00"}}>{sub.state.message} <Link href="/settings/assinatura">Ver assinatura</Link></div>}{me&&!me.emailVerifiedAt&&<div className="badge" role="status" style={{display:"flex",gap:12,alignItems:"center",margin:"0 0 12px",padding:"10px 14px",background:"#fff7e6",color:"#5a3a00"}}><span>E-mail ainda não confirmado. Confira sua caixa de entrada.</span><form action={reenviarConfirmacaoForm}><button className="secondary">Reenviar e-mail de confirmação</button></form></div>}{children}</main></div>
}
