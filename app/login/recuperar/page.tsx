import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActiveSession } from "@/lib/session";
import { SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src";
import { pedirRecuperacaoAction } from "./actions";

export const metadata: Metadata = { title: "Esqueci minha senha — Moto-OS" };

const ERRORS: Record<string, string> = {
  email: "Informe um e-mail válido.",
  token: "Link inválido, vencido ou já usado. Peça um link novo abaixo.",
};

export default async function Recuperar({ searchParams }: { searchParams: Promise<{ error?: string; enviado?: string }> }) {
  if (await getActiveSession()) redirect("/");
  const q = await searchParams;
  const error = q.error ? ERRORS[q.error] ?? ERRORS.email : null;
  return (
    <div className="login">
      <div className="card">
        <div className="logo-big">Moto-<span>OS</span></div>
        <p className="muted">Esqueci minha senha</p>
        {q.enviado === "1" ? (
          <div className="stack">
            <p role="status" className="badge ok" style={{ display: "block", borderRadius: 12 }}>Se existir uma conta com esse e-mail, enviamos um link para criar uma senha nova.</p>
            <p className="muted tiny">O link vale por 1 hora. Confira também o spam. Não chegou em alguns minutos? Peça de novo ou escreva para <a href={supportMailto("Não consigo entrar no Moto-OS")} style={{ color: "var(--accent)" }}>{SUPPORT_EMAIL}</a>.</p>
            <Link className="btn secondary" href="/login">Voltar ao login</Link>
          </div>
        ) : (
          <>
            {error && <p role="alert" className="badge danger" style={{ display: "block", borderRadius: 12 }}>{error}</p>}
            <p className="tiny muted">Digite o e-mail da sua conta. Enviaremos um link para você criar uma senha nova.</p>
            <form action={pedirRecuperacaoAction} className="stack">
              <div className="field"><label htmlFor="email">E-mail</label><input id="email" name="email" type="email" required maxLength={254} autoComplete="email" autoFocus /></div>
              <button>Enviar link</button>
            </form>
            <p className="muted tiny" style={{ marginTop: 12 }}><Link href="/login" style={{ color: "var(--accent)" }}>Voltar ao login</Link></p>
          </>
        )}
      </div>
    </div>
  );
}
