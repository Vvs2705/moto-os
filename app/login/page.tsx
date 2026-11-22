import Link from "next/link";
import { loginAction } from "@/app/actions";
import { getActiveSession } from "@/lib/session";
import { redirect } from "next/navigation";
import { SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src";
import tauriConf from "@/apps/desktop/src-tauri/tauri.conf.json";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Logo } from "./Logo";
import { SubmitButton } from "./SubmitButton";

// Instalador do app da oficina: arquivo estático em public/ (atualizado por `npm run desktop:publish`).
const INSTALLER_URL = "/Moto-OS-setup.exe";
// Hash publicado junto do instalador (npm run desktop:publish).
let installerSha256: string | null = null;
try { installerSha256 = readFileSync(path.join(process.cwd(), "public", "Moto-OS-setup.exe.sha256"), "utf8").trim(); } catch { installerSha256 = null; }

const OK: Record<string, string> = { email: "E-mail confirmado. Entre para continuar.", senha: "Senha nova salva. Entre com ela." };

// Senha errada continua genérica (não revela se o e-mail existe). Os demais são estados do 2º fator.
const ERRORS: Record<string, string> = {
  "1": "E-mail ou senha inválidos.",
  "2fa": "A verificação em duas etapas expirou. Entre novamente.",
  "2fa_limite": "Muitas tentativas de código. Aguarde 15 minutos e entre novamente.",
};

// Exemplo ilustrativo do pátio (dados fictícios, só para a animação da tela de entrada).
const DEMO_CARDS = [
  { os: "1042", model: "Honda CG 160", status: "Em serviço", tone: "tone-accent", delay: "0.9s" },
  { os: "1043", model: "Yamaha Fazer 250", status: "Aguardando peça", tone: "tone-danger", delay: "1.35s" },
  { os: "1044", model: "Honda Biz 125", status: "Orçamento enviado", tone: "tone-warn", delay: "1.8s" },
  { os: "1045", model: "Honda PCX 160", status: "Pronta para retirada", tone: "tone-ok", delay: "2.25s" },
] as const;

export default async function Login({searchParams}:{searchParams:Promise<{error?:string;ok?:string}>}) {
 if(await getActiveSession()) redirect("/");
 const q=await searchParams;
 const error=q.error?ERRORS[q.error]??ERRORS["1"]:null;
 const ok=q.ok?OK[q.ok]??null:null;
 return (
  <div className="auth">
   <main className="auth-panel">
    <div className="auth-box">
     <Logo />
     <h1 className="auth-title">Entrar na oficina</h1>
     <p className="auth-sub">Acesse o pátio, as ordens de serviço e o caixa.</p>
     {error&&<p role="alert" className="alert danger">{error}</p>}
     {ok&&<p role="status" className="alert ok">{ok}</p>}
     <form action={loginAction} className="stack">
      <div className="field"><label htmlFor="email">E-mail</label><input id="email" name="email" type="email" required autoComplete="email" autoCapitalize="none" spellCheck={false}/></div>
      <div className="field"><label htmlFor="password">Senha</label><input id="password" name="password" type="password" required autoComplete="current-password"/></div>
      <SubmitButton pendingLabel="Entrando...">Entrar</SubmitButton>
     </form>
     <div className="auth-links">
      <p><Link href="/login/recuperar">Esqueci minha senha</Link></p>
      <p className="muted">Ainda não tem conta? <Link href="/cadastro">Criar conta</Link></p>
     </div>
     <div className="auth-sep" aria-hidden="true">app para computador</div>
     <section className="dl" aria-labelledby="dl-title">
      <h2 id="dl-title">App da oficina para Windows <small>(funciona sem internet)</small></h2>
      <a className="btn secondary" href={INSTALLER_URL} download>Baixar instalador · versão {tauriConf.version}</a>
      <p className="muted tiny" style={{margin:0}}>Requer Windows 10 ou 11, 64 bits.</p>
      <details>
       <summary>Verificar o instalador</summary>
       <p>Se o Windows alertar sobre editor desconhecido (SmartScreen), clique em &quot;Mais informações&quot; e depois em &quot;Executar assim mesmo&quot;.</p>
       {installerSha256&&<p>SHA-256 do instalador: <code>{installerSha256}</code>. Confira no Windows com <code>certutil -hashfile Moto-OS-setup.exe SHA256</code>.</p>}
      </details>
     </section>
     <p className="auth-support">Precisa de ajuda? <a href={supportMailto("Ajuda com o Moto-OS")}>{SUPPORT_EMAIL}</a></p>
    </div>
   </main>

   <section className="auth-hero" aria-label="Sobre o Moto-OS">
    <div className="hero-copy">
     <div className="hero-eyebrow"><span className="pulse" aria-hidden="true"/><span className="lbl">Pátio da oficina, ao vivo</span></div>
     <p className="hero-title">Cada moto no <em>lugar certo</em>, do balcão à retirada.</p>
     <p className="hero-lead">Ordens de serviço, orçamentos, estoque e caixa num painel só. E o app da oficina segue funcionando mesmo sem internet.</p>
    </div>
    <div className="ym" aria-hidden="true">
     <div className="ym-head"><span className="lbl">Pátio</span><span className="lbl">hoje</span></div>
     <div className="ym-body">
      <svg className="ym-gauge" viewBox="0 0 200 200" focusable="false">
       <defs><linearGradient id="ymGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff8b45"/><stop offset="1" stopColor="#d9520c"/></linearGradient></defs>
       <path className="ticks" d="M34.95 165.05 A92 92 0 1 1 165.05 165.05"/>
       <path className="trk" d="M44.85 155.15 A78 78 0 1 1 155.15 155.15"/>
       <path className="val" d="M44.85 155.15 A78 78 0 1 1 155.15 155.15"/>
       <g className="sweep"><circle cx="100" cy="22" r="6"/></g>
       <text className="num" x="100" y="112">7</text>
       <text className="cap" x="100" y="132">MOTOS NO PÁTIO</text>
      </svg>
      <ul className="ym-cards">
       {DEMO_CARDS.map(c=>(
        <li key={c.os} className={`ym-card ${c.tone}`} style={{"--d":c.delay} as React.CSSProperties}>
         <span className="os">OS <b>{c.os}</b></span>
         <span className="model">{c.model}</span>
         <span className={`chip ${c.tone}`}>{c.status}</span>
        </li>
       ))}
      </ul>
     </div>
     <p className="ym-foot">Exemplo ilustrativo</p>
    </div>
   </section>
  </div>
 );
}
