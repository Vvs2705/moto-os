import { loginAction } from "@/app/actions";
import { getSession } from "@/lib/session";
import { redirect } from "next/navigation";
export default async function Login({searchParams}:{searchParams:Promise<{error?:string}>}) {
 if(await getSession()) redirect("/");
 const q=await searchParams;
 return <div className="login"><div className="card"><div className="logo-big">Caio <span>Motos</span></div><p className="muted">Sistema de gestão da oficina</p>{q.error&&<p className="badge danger">E-mail ou senha inválidos.</p>}<form action={loginAction} className="stack"><div className="field"><label>E-mail</label><input name="email" type="email" defaultValue="admin@caiomotos.local" required/></div><div className="field"><label>Senha</label><input name="password" type="password" defaultValue="Admin123!" required/></div><button>Entrar</button></form></div></div>
}