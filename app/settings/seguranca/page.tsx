import { AppShell } from "@/components/AppShell";
import { Field } from "@/components/FormField";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { otpauthUri } from "@/lib/totp";
import { PASSWORD_MIN_LENGTH } from "@/packages/domain/src";
import { cancelTwoFactorSetupAction, changePasswordAction, disableTwoFactorAction, startTwoFactorSetupAction } from "./actions";
import { ConfirmForm } from "./confirm-form";

const SAVED: Record<string, string> = { senha: "Senha alterada.", "2fa_off": "Verificação em duas etapas desativada." };

export default async function Seguranca({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const s = await requireSession();
  const { error, saved } = await searchParams;
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { email: true, twoFactorEnabled: true, totpSecret: true, recoveryCodes: true } });
  const setupPending = !u.twoFactorEnabled && !!u.totpSecret;

  return <AppShell title="Segurança da conta">
    <div className="grid">
      <section className="card span6">
        <h2>Verificação em duas etapas</h2>
        {error && <p role="alert" className="badge danger">{error}</p>}
        {saved && SAVED[saved] && <p role="status" className="badge">{SAVED[saved]}</p>}

        {u.twoFactorEnabled && <div className="stack">
          <p><span className="badge">Ativa</span> Ao entrar, além da senha, pedimos o código do aplicativo autenticador.</p>
          <p className="muted">Códigos de recuperação restantes: {u.recoveryCodes.length}. Para gerar novos, desative e ative novamente.</p>
          <h3>Desativar</h3>
          <form action={disableTwoFactorAction} className="stack">
            <Field label="Senha atual"><input name="password" type="password" autoComplete="current-password" required /></Field>
            <Field label="Código do aplicativo (ou um código de recuperação)"><input name="code" autoComplete="one-time-code" required /></Field>
            <button className="secondary">Desativar verificação em duas etapas</button>
          </form>
        </div>}

        {!u.twoFactorEnabled && !setupPending && <div className="stack">
          <p>Protege sua conta mesmo que a senha vaze: o acesso passa a exigir um código de 6 dígitos gerado no seu celular (Google Authenticator, Microsoft Authenticator, Authy etc.).</p>
          <form action={startTwoFactorSetupAction}><button>Ativar verificação em duas etapas</button></form>
        </div>}

        {setupPending && u.totpSecret && <div className="stack">
          <p><strong>1.</strong> No aplicativo autenticador, escolha <em>adicionar conta / inserir chave manualmente</em> e digite a chave abaixo (conta: <code>{u.email}</code>, baseada em tempo).</p>
          <p><code style={{ fontSize: "1.1rem", letterSpacing: ".08em" }}>{u.totpSecret.match(/.{1,4}/g)?.join(" ")}</code></p>
          <details><summary className="muted">Ou cole este endereço no aplicativo</summary><p><code style={{ wordBreak: "break-all" }}>{otpauthUri(u.email, u.totpSecret)}</code></p></details>
          <p><strong>2.</strong> Digite o código que o aplicativo mostrar para confirmar.</p>
          <ConfirmForm />
          <form action={cancelTwoFactorSetupAction}><button className="secondary">Cancelar configuração</button></form>
        </div>}
      </section>

      <section className="card span6">
        <h2>Trocar senha</h2>
        <p className="muted">Mínimo de {PASSWORD_MIN_LENGTH} caracteres, com letra maiúscula, minúscula, número e caractere especial.</p>
        <form action={changePasswordAction} className="stack">
          <Field label="Senha atual"><input name="currentPassword" type="password" autoComplete="current-password" required /></Field>
          <Field label="Nova senha"><input name="newPassword" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} required /></Field>
          <Field label="Confirmar nova senha"><input name="confirmPassword" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} required /></Field>
          <button>Alterar senha</button>
        </form>
      </section>
    </div>
  </AppShell>;
}
