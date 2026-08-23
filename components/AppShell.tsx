import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { requireSession } from "@/lib/session";
const items=[["/","Dashboard"],["/yard","Pátio"],["/customers","Clientes"],["/vehicles","Motos"],["/quotes","Orçamentos"],["/orders","Ordens de Serviço"],["/inventory","Estoque / Peças"],["/finance","Financeiro"],["/cash","Caixa"],["/reports","Relatórios"],["/audit","Auditoria"],["/settings","Configurações"]];
export async function AppShell({children,title}:{children:React.ReactNode;title:string}) {
 const s=await requireSession();
 return <div className="shell"><aside className="sidebar"><div className="brand">Caio <span>Motos</span></div><div className="subtitle">Oficina OS • MVP</div><nav className="nav">{items.map(([href,label])=><Link key={href} href={href}>{label}</Link>)}</nav></aside><main className="main"><header className="topbar"><h1>{title}</h1><div className="user"><span>{s.name} · {s.role}</span><form action={logoutAction}><button className="secondary">Sair</button></form></div></header>{children}</main></div>
}