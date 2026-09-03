"use client";
import { useActionState } from "react";
import { Field } from "@/components/FormField";
import { confirmTwoFactorAction, type ConfirmState } from "./actions";

// Cliente só para receber o retorno da action: os códigos de recuperação aparecem UMA vez, nunca via URL.
export function ConfirmForm() {
  const [state, action, pending] = useActionState<ConfirmState, FormData>(confirmTwoFactorAction, {});
  if (state.recoveryCodes) {
    return <div className="stack">
      <p role="status" className="badge">Verificação em duas etapas ativada.</p>
      <p><strong>Guarde estes códigos de recuperação agora.</strong> Eles aparecem só desta vez. Cada um vale para um único acesso caso você perca o aplicativo autenticador.</p>
      <ul>{state.recoveryCodes.map((c) => <li key={c}><code>{c}</code></li>)}</ul>
      <a className="btn" href="/settings/seguranca">Já guardei os códigos</a>
    </div>;
  }
  return <form action={action} className="stack">
    <Field label="Código de 6 dígitos mostrado no aplicativo"><input name="code" inputMode="numeric" autoComplete="one-time-code" required /></Field>
    {state.error && <p role="alert" className="badge danger">{state.error}</p>}
    <button disabled={pending}>Confirmar e ativar</button>
  </form>;
}
