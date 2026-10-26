"use client";
import { userErrorMessage } from "@/packages/domain/src/user-error";
import { SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src/support";

// Em produção o Next não repassa `error.message` de Server Action ao navegador: chega um aviso genérico em inglês.
// As mensagens de negócio ("Estoque insuficiente.", "Abra o caixa primeiro.") são lançadas com `userError`, que
// leva o texto no digest. Erro inesperado nunca mostra o texto cru: só a frase genérica e o código para o suporte.
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const message = userErrorMessage(error.digest);
  return (
    <div className="login">
      <div className="card">
        <div className="logo-big">Moto-<span>OS</span></div>
        <h2 style={{ marginTop: 8 }}>Não foi possível concluir</h2>
        <p role="alert" className="badge danger" style={{ display: "block", margin: "12px 0" }}>
          {message ?? "Ocorreu um erro inesperado."}
        </p>
        <p className="muted">
          Nada foi perdido: volte e tente de novo. Se continuar, escreva para <a href={supportMailto("Erro no Moto-OS")} style={{ color: "var(--accent)" }}>{SUPPORT_EMAIL}</a> informando o horário e o que estava fazendo.
        </p>
        <div className="actions" style={{ marginTop: 16 }}>
          <button onClick={reset}>Tentar de novo</button>
          <a className="btn secondary" href="/">Ir para o início</a>
        </div>
        {!message && error.digest && <p className="muted tiny" style={{ marginTop: 12 }}>Código para o suporte: {error.digest}</p>}
      </div>
    </div>
  );
}
