"use client";

// Sem este arquivo, qualquer erro de Server Action mostra a tela padrão do Next em inglês
// ("Application error: a server-side exception has occurred") e engole as mensagens que o
// sistema escreve em português ("Estoque insuficiente.", "Abra o caixa primeiro.").
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="login">
      <div className="card">
        <div className="logo-big">Moto-<span>OS</span></div>
        <h2 style={{ marginTop: 8 }}>Não foi possível concluir</h2>
        <p role="alert" className="badge danger" style={{ display: "block", margin: "12px 0" }}>
          {error.message || "Ocorreu um erro inesperado."}
        </p>
        <p className="muted">
          Nada foi perdido: volte e tente de novo. Se continuar, avise o suporte informando o horário e o que estava fazendo.
        </p>
        <div className="actions" style={{ marginTop: 16 }}>
          <button onClick={reset}>Tentar de novo</button>
          <a className="btn secondary" href="/">Ir para o início</a>
        </div>
        {error.digest && <p className="muted tiny" style={{ marginTop: 12 }}>Código para o suporte: {error.digest}</p>}
      </div>
    </div>
  );
}
