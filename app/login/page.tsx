import Link from "next/link";
import { loginAction } from "@/app/actions";
import { getActiveSession } from "@/lib/session";
import { redirect } from "next/navigation";
import { SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src";
import tauriConf from "@/apps/desktop/src-tauri/tauri.conf.json";
import { readFileSync } from "node:fs";
import path from "node:path";

// Instalador do app da oficina: arquivo estático em public/ (atualizado por `npm run desktop:publish`).
const INSTALLER_URL = "/Moto-OS-setup.exe";
// Hash publicado junto do instalador (npm run desktop:publish). O caminho literal faz a Vercel empacotar o arquivo com a função.
let installerSha256: string | null = null;
try { installerSha256 = readFileSync(path.join(process.cwd(), "public", "Moto-OS-setup.exe.sha256"), "utf8").trim(); } catch { installerSha256 = null; }

const OK: Record<string, string> = { email: "E-mail confirmado. Entre para continuar.", senha: "Senha nova salva. Entre com ela." };

// Senha errada continua genérica (não revela se o e-mail existe). Os demais são estados do 2º fator.
const ERRORS: Record<string, string> = {
  "1": "E-mail ou senha inválidos.",
  "2fa": "A verificação em duas etapas expirou. Entre novamente.",
  "2fa_limite": "Muitas tentativas de código. Aguarde 15 minutos e entre novamente.",
};

export default async function Login({searchParams}:{searchParams:Promise<{error?:string;ok?:string}>}) {
 if(await getActiveSession()) redirect("/");
 const q=await searchParams;
 const error=q.error?ERRORS[q.error]??ERRORS["1"]:null;
 const ok=q.ok?OK[q.ok]??null:null;
 return <div className="login"><div className="card"><div className="logo-big">Moto-<span>OS</span></div><p className="muted">Sistema de gestão da oficina</p>{error&&<p role="alert" className="badge danger">{error}</p>}{ok&&<p role="status" className="badge">{ok}</p>}<form action={loginAction} className="stack"><div className="field"><label>E-mail</label><input name="email" type="email" required/></div><div className="field"><label>Senha</label><input name="password" type="password" required/></div><button>Entrar</button></form><p className="muted tiny" style={{marginTop:10}}><Link href="/login/recuperar" style={{color:"var(--accent)"}}>Esqueci minha senha</Link></p><p className="muted">Ainda não tem conta? <Link href="/cadastro" style={{color:"var(--accent)"}}>Criar conta</Link></p><hr style={{border:0,borderTop:"1px solid var(--line)",margin:"16px 0"}}/><p className="muted" style={{marginBottom:8}}>Aplicativo da oficina para Windows (funciona sem internet)</p><a className="btn secondary" href={INSTALLER_URL} download style={{textDecoration:"none",width:"100%"}}>Baixar instalador · versão {tauriConf.version}</a><p className="muted tiny" style={{marginTop:8}}>Windows 10 ou 11, 64 bits. Se o Windows alertar sobre editor desconhecido, clique em "Mais informações" e depois em "Executar assim mesmo".</p>{installerSha256&&<p className="muted tiny" style={{marginTop:8,wordBreak:"break-all"}}>SHA-256 do instalador: <code>{installerSha256}</code>. Confira no Windows com <code>certutil -hashfile Moto-OS-setup.exe SHA256</code>.</p>}<p className="muted tiny" style={{marginTop:12}}>Suporte: <a href={supportMailto("Ajuda com o Moto-OS")} style={{color:"var(--accent)"}}>{SUPPORT_EMAIL}</a></p></div></div>
}
