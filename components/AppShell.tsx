import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { can, pagePermission, requireSession } from "@/lib/session";
import { roleLabel, SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src";
import { getSubscription } from "@/lib/billing";
import { db } from "@/lib/db";
import { reenviarConfirmacaoForm } from "@/app/cadastro/actions";
const items=[["/","Dashboard"],["/yard","Pátio"],["/customers","Clientes"],["/vehicles","Motos"],["/quotes","Orçamentos"],["/orders","Ordens de Serviço"],["/inventory","Estoque / Peças"],["/finance","Financeiro"],["/cash","Caixa"],["/reports","Relatórios"],["/audit","Auditoria"],["/settings","Configurações"]];
// rota → permissão vem de lib/session (a mesma que requirePage usa na página); rota sem entrada aparece para todo mundo
const perm:Record<string,string>=pagePermission;
export async function AppShell({children,title}:{children:React.ReactNode;title:string}) {
 const s=await requireSession();
 const [sub,me]=await Promise.all([getSubscription(s.organizationId),db.user.findUnique({where:{id:s.userId},select:{emailVerifiedAt:true}})]);
 const visible=items.filter(([href])=>!perm[href]||can(s.role,perm[href]));
 return <div className="shell"><aside className="sidebar"><div className="brand">Moto-<span>OS</span></div><div className="subtitle">Gestão de oficina</div><nav className="nav">{visible.map(([href,label])=><Link key={href} href={href}>{label}</Link>)}</nav><p className="muted tiny support-line">Ajuda: <a href={supportMailto("Ajuda com o Moto-OS")}>{SUPPORT_EMAIL}</a></p></aside><main className="main"><header className="topbar"><h1>{title}</h1><div className="user"><span>{s.name} · {roleLabel(s.role)}</span><form action={logoutAction}><button className="secondary">Sair</button></form></div></header>{sub.state.effective!=="ACTIVE"&&<div className="badge" role="status" style={{display:"block",margin:"0 0 12px",padding:"10px 14px",borderRadius:12,background:sub.state.readOnly?"#fee":"#fff7e6",color:"#5a3a00"}}>{sub.state.message} <Link href="/settings/assinatura">Ver assinatura</Link></div>}{me&&!me.emailVerifiedAt&&<div className="badge" role="status" style={{display:"flex",flexWrap:"wrap",gap:12,alignItems:"center",margin:"0 0 12px",padding:"10px 14px",borderRadius:12,background:"#fff7e6",color:"#5a3a00"}}><span>E-mail ainda não confirmado. Confira sua caixa de entrada.</span><form action={reenviarConfirmacaoForm}><button className="secondary">Reenviar e-mail de confirmação</button></form></div>}{children}</main></div>
}
