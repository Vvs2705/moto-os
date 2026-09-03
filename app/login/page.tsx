import Link from "next/link";
import { loginAction } from "@/app/actions";
import { getSession } from "@/lib/session";
import { redirect } from "next/navigation";
import tauriConf from "@/apps/desktop/src-tauri/tauri.conf.json";

// Instalador do app da oficina: arquivo estático em public/ (atualizado por `npm run desktop:publish`).
const INSTALLER_URL = "/Moto-OS-setup.exe";

// Senha errada continua genérica (não revela se o e-mail existe). Os demais são estados do 2º fator.
const ERRORS: Record<string, string> = {
  "1": "E-mail ou senha inválidos.",
  "2fa": "A verificação em duas etapas expirou. Entre novamente.",
  "2fa_limite": "Muitas tentativas de código. Entre novamente para tentar de novo.",
};

export default async function Login({searchParams}:{searchParams:Promise<{error?:string}>}) {
 if(await getSession()) redirect("/");
 const q=await searchParams;
 const error=q.error?ERRORS[q.error]??ERRORS["1"]:null;
 return <div className="login"><div className="card"><div className="logo-big">Moto-<span>OS</span></div><p className="muted">Sistema de gestão da oficina</p>{error&&<p role="alert" className="badge danger">{error}</p>}<form action={loginAction} className="stack"><div className="field"><label>E-mail</label><input name="email" type="email" required/></div><div className="field"><label>Senha</label><input name="password" type="password" required/></div><button>Entrar</button></form><p className="muted">Ainda não tem conta? <Link href="/cadastro">Criar conta</Link></p><hr style={{border:0,borderTop:"1px solid var(--line)",margin:"16px 0"}}/><p className="muted" style={{marginBottom:8}}>Aplicativo da oficina para Windows (funciona sem internet)</p><a className="btn secondary" href={INSTALLER_URL} download style={{textDecoration:"none",width:"100%"}}>Baixar instalador · versão {tauriConf.version}</a><p className="muted tiny" style={{marginTop:8}}>Windows 10 ou 11, 64 bits. Se o Windows alertar sobre editor desconhecido, clique em "Mais informações" e depois em "Executar assim mesmo".</p></div></div>
}
