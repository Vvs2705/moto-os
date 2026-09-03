import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { PASSWORD_MIN_LENGTH } from "@/packages/domain/src";
import { signupAction } from "./actions";

export default async function Cadastro({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getSession()) redirect("/");
  const q = await searchParams;
  // Texto vem da própria action (via ?error=); corta o tamanho para não virar cartaz de phishing por link forjado.
  const error = q.error?.slice(0, 160);
  return (
    <div className="login">
      <div className="card">
        <div className="logo-big">Moto<span>-OS</span></div>
        <p className="muted">Crie a conta da sua oficina</p>
        {error && <p className="badge danger">{error}</p>}
        <form action={signupAction} className="stack">
          <div className="field"><label htmlFor="orgName">Nome da oficina</label><input id="orgName" name="orgName" required minLength={2} maxLength={80} autoComplete="organization" /></div>
          <div className="field"><label htmlFor="name">Seu nome</label><input id="name" name="name" required minLength={2} maxLength={80} autoComplete="name" /></div>
          <div className="field"><label htmlFor="email">E-mail</label><input id="email" name="email" type="email" required maxLength={254} autoComplete="email" /></div>
          <div className="field">
            <label htmlFor="password">Senha</label>
            <input id="password" name="password" type="password" required minLength={PASSWORD_MIN_LENGTH} autoComplete="new-password" aria-describedby="password-help" />
            <p id="password-help" className="muted tiny">Mínimo {PASSWORD_MIN_LENGTH} caracteres, com 1 letra maiúscula, 1 minúscula, 1 número e 1 caractere especial (ex.: ! @ # $ %).</p>
          </div>
          <div className="field"><label htmlFor="confirm">Confirmar senha</label><input id="confirm" name="confirm" type="password" required minLength={PASSWORD_MIN_LENGTH} autoComplete="new-password" /></div>
          {/* Honeypot anti-bot: fora da tela e fora da ordem de tabulação; humano nunca preenche. */}
          <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, opacity: 0 }} />
          <label className="tiny" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" name="terms" required style={{ width: "auto", marginTop: 2 }} />
            {/* ponytail: sem link — /termos e /privacidade ainda não existem como rota; linkar quando existirem. */}
            <span>Li e aceito os termos de uso e a política de privacidade.</span>
          </label>
          <button>Criar conta</button>
        </form>
        <p className="muted tiny" style={{ marginTop: 12 }}>Já tem conta? <Link href="/login" style={{ color: "var(--accent)" }}>Entrar</Link></p>
      </div>
    </div>
  );
}
