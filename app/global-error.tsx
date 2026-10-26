"use client";
import "./globals.css";
import { SUPPORT_EMAIL, supportMailto } from "@/packages/domain/src/support";

// Erro no layout raiz: sem este arquivo o Next mostra a tela padrão em inglês. Substitui o layout, por isso tem <html>.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body>
        <div className="login">
          <div className="card">
            <div className="logo-big">Moto-<span>OS</span></div>
            <h2 style={{ marginTop: 8 }}>O sistema não carregou</h2>
            <p role="alert" className="muted" style={{ margin: "12px 0" }}>
              Ocorreu um erro inesperado. Nada foi perdido: tente de novo em instantes. Se continuar, escreva para <a href={supportMailto("Erro no Moto-OS")} style={{ color: "var(--accent)" }}>{SUPPORT_EMAIL}</a>.
            </p>
            <div className="actions" style={{ marginTop: 16 }}>
              <button onClick={reset}>Tentar de novo</button>
              <a className="btn secondary" href="/">Ir para o início</a>
            </div>
            {error.digest && <p className="muted tiny" style={{ marginTop: 12 }}>Código para o suporte: {error.digest}</p>}
          </div>
        </div>
      </body>
    </html>
  );
}
