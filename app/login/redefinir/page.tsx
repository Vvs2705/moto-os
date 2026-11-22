import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { hashToken } from "@/app/cadastro/verify-token";
import { PASSWORD_MIN_LENGTH } from "@/packages/domain/src";
import { redefinirSenhaAction } from "../recuperar/actions";
import { formatoTokenValido, tokenVigente } from "../recuperar/reset-token";
import { Logo } from "../Logo";
import { SubmitButton } from "../SubmitButton";

// O token está na URL: sem Referer para nenhum link externo desta página.
export const metadata: Metadata = { title: "Criar senha nova — Moto-OS", referrer: "no-referrer" };

const ERRORS: Record<string, string> = {
  senha: `A senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres, com 1 letra maiúscula, 1 minúscula, 1 número e 1 caractere especial.`,
  confirmacao: "As senhas não coincidem.",
};

export default async function Redefinir({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const q = await searchParams;
  const token = q.token ?? "";
  if (!formatoTokenValido(token)) redirect("/login/recuperar?error=token");
  const user = await db.user.findUnique({ where: { passwordResetTokenHash: hashToken(token) }, select: { active: true, passwordResetExpiresAt: true } });
  if (!user?.active || !tokenVigente(user.passwordResetExpiresAt)) redirect("/login/recuperar?error=token");
  const error = q.error ? ERRORS[q.error] ?? null : null;
  return (
    <main className="login">
      <div className="card">
        <Logo />
        <h1 className="auth-title">Criar senha nova</h1>
        {error && <p role="alert" className="alert danger">{error}</p>}
        <form action={redefinirSenhaAction} className="stack">
          <input type="hidden" name="token" value={token} />
          <div className="field">
            <label htmlFor="password">Senha nova</label>
            <input id="password" name="password" type="password" required minLength={PASSWORD_MIN_LENGTH} autoComplete="new-password" aria-describedby="password-help" autoFocus />
            <p id="password-help" className="muted tiny">Mínimo {PASSWORD_MIN_LENGTH} caracteres, com 1 letra maiúscula, 1 minúscula, 1 número e 1 caractere especial (ex.: ! @ # $ %).</p>
          </div>
          <div className="field"><label htmlFor="confirm">Confirmar senha nova</label><input id="confirm" name="confirm" type="password" required minLength={PASSWORD_MIN_LENGTH} autoComplete="new-password" /></div>
          <SubmitButton pendingLabel="Salvando...">Salvar senha nova</SubmitButton>
        </form>
        <p className="muted tiny" style={{ marginTop: 14 }}>Ao salvar, todos os navegadores e computadores conectados saem e precisam entrar com a senha nova. <Link href="/login">Voltar ao login</Link></p>
      </div>
    </main>
  );
}
