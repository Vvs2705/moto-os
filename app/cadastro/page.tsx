import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getActiveSession } from "@/lib/session";
import { PASSWORD_MIN_LENGTH } from "@/packages/domain/src";
import { reenviarConfirmacaoForm, signupAction } from "./actions";

// Mensagens por código: a URL só carrega ?error=<codigo>. Código desconhecido cai na genérica.
const ERRORS: Record<string, string> = {
  oficina: "Informe o nome da oficina (2 a 80 caracteres).",
  nome: "Informe seu nome (2 a 80 caracteres).",
  email: "Informe um e-mail válido.",
  senha: `A senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres, com 1 letra maiúscula, 1 minúscula, 1 número e 1 caractere especial.`,
  confirmacao: "As senhas não coincidem.",
  termos: "É preciso aceitar os termos de uso e a política de privacidade para continuar.",
  // Não confirma nem nega que o e-mail já existe (anti-enumeração).
  duplicado: "Não foi possível criar a conta com esses dados. Se já tem conta, entre.",
  limite: "Muitos cadastros feitos desta rede na última hora. Tente de novo mais tarde.",
  token: "Link inválido ou expirado. Faça login e peça um novo link.",
};
const REENVIO: Record<string, { texto: string; classe: string }> = {
  ok: { texto: "Novo link enviado. Confira sua caixa de entrada (e o spam).", classe: "ok" },
  ja: { texto: "Seu e-mail já está confirmado.", classe: "ok" },
  limite: { texto: "Já enviamos um link há pouco. Aguarde 10 minutos para pedir outro.", classe: "warn" },
  falha: { texto: "Não conseguimos enviar o e-mail agora. Tente de novo mais tarde.", classe: "danger" },
};

type Query = { error?: string; enviado?: string; reenvio?: string };

export default async function Cadastro({ searchParams }: { searchParams: Promise<Query> }) {
  const q = await searchParams;
  const session = await getActiveSession();
  if (q.enviado === "1") return session ? <Sucesso userId={session.userId} reenvio={q.reenvio} /> : redirect("/login");
  if (session) redirect("/");
  const error = q.error ? ERRORS[q.error] ?? "Não foi possível criar a conta. Confira os dados e tente de novo." : null;
  return (
    <div className="login">
      <div className="card">
        <div className="logo-big">Moto<span>-OS</span></div>
        <p className="muted">Crie a conta da sua oficina</p>
        {error && <p role="alert" className="badge danger">{error}</p>}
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
            <span>
              Li e aceito os <Link href="/termos" target="_blank" rel="noopener" style={{ color: "var(--accent)" }}>termos de uso</Link> e a{" "}
              <Link href="/privacidade" target="_blank" rel="noopener" style={{ color: "var(--accent)" }}>política de privacidade</Link>.
              Teste grátis de 14 dias, sem cartão.
            </span>
          </label>
          <button>Criar conta</button>
        </form>
        <p className="muted tiny" style={{ marginTop: 12 }}>Já tem conta? <Link href="/login" style={{ color: "var(--accent)" }}>Entrar</Link></p>
      </div>
    </div>
  );
}

/** Tela de sucesso: e-mail vem do banco pela sessão (nunca pela URL). O sistema já está liberado; a confirmação não trava o teste. */
async function Sucesso({ userId, reenvio }: { userId: string; reenvio?: string }) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
  if (!user) redirect("/login");
  const aviso = reenvio ? REENVIO[reenvio] : null;
  return (
    <div className="login">
      <div className="card stack">
        <div className="logo-big">Moto<span>-OS</span></div>
        <h2 style={{ margin: 0 }}>Conta criada!</h2>
        {user.emailVerifiedAt ? (
          <p className="badge ok">E-mail confirmado. Tudo certo.</p>
        ) : (
          <>
            <p style={{ margin: 0 }}>Enviamos um e-mail de confirmação para <strong>{user.email}</strong>. Abra a mensagem e clique em <em>Confirmar e-mail</em>. O link vale por 48 horas.</p>
            <p className="muted tiny" style={{ margin: 0 }}>Também enviamos as regras do teste grátis e da assinatura. Você já pode usar o sistema enquanto isso.</p>
          </>
        )}
        {aviso && <p role="status" className={`badge ${aviso.classe}`}>{aviso.texto}</p>}
        <a className="btn" href="/">Ir para o sistema</a>
        {!user.emailVerifiedAt && (
          <form action={reenviarConfirmacaoForm}><button type="submit" className="secondary" style={{ width: "100%" }}>Não recebi, reenviar e-mail</button></form>
        )}
      </div>
    </div>
  );
}
