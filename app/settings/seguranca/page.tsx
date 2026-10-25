import { AppShell } from "@/components/AppShell";
import { webDeviceId } from "@/lib/sync/web-events";
import { Field } from "@/components/FormField";
import { db } from "@/lib/db";
import { LOCK_MINUTES, requireSession } from "@/lib/session";
import { otpauthUri } from "@/lib/totp";
import { PASSWORD_MIN_LENGTH } from "@/packages/domain/src";
import { cancelTwoFactorSetupAction, changePasswordAction, disableTwoFactorAction, revokeDeviceAction, startTwoFactorSetupAction } from "./actions";
import { ConfirmForm } from "./confirm-form";

const SAVED: Record<string, string> = { senha: "Senha alterada. As outras sessões e dispositivos precisarão entrar de novo.", "2fa_off": "Verificação em duas etapas desativada.", dispositivo: "Dispositivo revogado. Ele não entra nem sincroniza mais com esta oficina." };
// código → mensagem (texto livre em ?error= era refletido na tela)
const ERRORS: Record<string, string> = {
  "2fa_ativa": "A verificação em duas etapas já está ativa.",
  "2fa_inativa": "A verificação em duas etapas não está ativa.",
  senha_atual: "Senha atual incorreta.",
  codigo: "Código inválido ou já utilizado.",
  codigo_limite: `Muitas tentativas de código. Aguarde ${LOCK_MINUTES} minutos.`,
  senha_politica: `A nova senha precisa de pelo menos ${PASSWORD_MIN_LENGTH} caracteres, com letra maiúscula, minúscula, número e caractere especial.`,
  confirmacao: "A confirmação não confere com a nova senha.",
  senha_igual: "A nova senha deve ser diferente da atual.",
  permissao: "Sem permissão para esta operação.",
};
const fmt = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

export default async function Seguranca({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const s = await requireSession();
  const { error, saved } = await searchParams;
  const u = await db.user.findUniqueOrThrow({ where: { id: s.userId }, select: { email: true, twoFactorEnabled: true, totpSecret: true, recoveryCodes: true } });
  const setupPending = !u.twoFactorEnabled && !!u.totpSecret;
  const manages = s.role === "OWNER" || s.role === "MANAGER";
  const devices = manages ? await db.device.findMany({ where: { organizationId: s.organizationId, id: { not: webDeviceId(s.organizationId) } }, orderBy: { lastSeenAt: "desc" } }) : [];

  return <AppShell title="Segurança da conta">
    <div className="grid">
      <section className="card span6">
        <h2>Verificação em duas etapas</h2>
        {error && ERRORS[error] && <p role="alert" className="badge danger">{ERRORS[error]}</p>}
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

      {manages && <section className="card span12">
        <h2>Dispositivos da oficina</h2>
        <p className="muted">Computadores com o aplicativo Moto-OS que já entraram nesta oficina. Revogar impede o dispositivo de entrar e sincronizar.</p>
        {devices.length === 0 ? <p className="muted">Nenhum dispositivo ainda.</p> : <table>
          <thead><tr><th>Nome</th><th>Plataforma</th><th>Versão</th><th>Último acesso</th><th>Situação</th><th></th></tr></thead>
          <tbody>{devices.map((d) => <tr key={d.id}>
            <td>{d.name}</td><td>{d.platform}</td><td>{d.appVersion}</td><td>{fmt(d.lastSeenAt)}</td>
            <td>{d.revokedAt ? <span className="badge danger">Revogado em {fmt(d.revokedAt)}</span> : <span className="badge">Ativo</span>}</td>
            <td>{!d.revokedAt && <form action={revokeDeviceAction}><input type="hidden" name="deviceId" value={d.id} /><button className="secondary">Revogar</button></form>}</td>
          </tr>)}</tbody>
        </table>}
      </section>}
    </div>
  </AppShell>;
}
