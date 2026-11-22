import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getActiveSession } from "@/lib/session";
import { SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src";
import { pedirRecuperacaoAction } from "./actions";
import { Logo } from "../Logo";
import { SubmitButton } from "../SubmitButton";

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
    <main className="login">
      <div className="card">
        <Logo />
        <h1 className="auth-title">Esqueci minha senha</h1>
        {q.enviado === "1" ? (
          <div className="stack">
            <p role="status" className="alert ok">Se existir uma conta com esse e-mail, enviamos um link para criar uma senha nova.</p>
            <p className="muted tiny" style={{ margin: 0 }}>O link vale por 1 hora. Confira também o spam. Não chegou em alguns minutos? Peça de novo ou escreva para <a href={supportMailto("Não consigo entrar no Moto-OS")}>{SUPPORT_EMAIL}</a>.</p>
            <Link className="btn secondary" href="/login">Voltar ao login</Link>
          </div>
        ) : (
          <>
            {error && <p role="alert" className="alert danger">{error}</p>}
            <p className="auth-sub">Digite o e-mail da sua conta. Enviaremos um link para você criar uma senha nova.</p>
            <form action={pedirRecuperacaoAction} className="stack">
              <div className="field"><label htmlFor="email">E-mail</label><input id="email" name="email" type="email" required maxLength={254} autoComplete="email" autoFocus /></div>
              <SubmitButton pendingLabel="Enviando...">Enviar link</SubmitButton>
            </form>
            <p className="auth-links"><Link href="/login">Voltar ao login</Link></p>
          </>
        )}
      </div>
    </main>
  );
}
