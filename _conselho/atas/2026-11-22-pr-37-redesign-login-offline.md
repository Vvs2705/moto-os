# Ata do Conselho — PR #37: redesign do login e reorganização (web + app offline)

- **Data:** 2026-11-22
- **Modo:** B
- **Projeto / repositório:** Vvs2705/moto-os · **PR:** #37
- **Pedido literal:** "começa a implementar o Moto-OS, analise a ordem dos texto, posição, refaça área de login e se necessario animação, a atualização precisa entrar na versão offline também".
- **Estado:** APROVADA

## 1. Triagem
SEGUIR: apresentação na web e no app offline (Tauri); auth, sync e banco local sem mudança de lógica. O merge faz deploy da web no
Cloud Run (`deploy-cloudrun.yml`); o instalador do desktop é gerado à mão.

## 2–4. Pareceres (independentes)
- Ciclo 1 (0f8df78): técnico e produto VETARAM o mesmo ponto — offline sem acesso salvo deixava o login sem botão utilizável
  (`apps/desktop/src/App.tsx:216/323/327`); produtor APROVOU com o mesmo comentário. Produto também pediu "Concluído" na coluna Pronto.
- Ciclo 2 (4ff2354): regra em função pura `loginButtons` (`apps/desktop/src/login-mode.ts`) com 4 casos testados; primário
  "Tentar mesmo assim" (online), `disabled={busy}`; COMPLETED em Pronto. Técnico rodou vitest desktop 16/16 e tsc raiz/desktop;
  CI "Testes, tipos e build" verde.
- Não bloqueantes: teste real de conexão (`fetch` com timeout) e testes no `tauri dev`/`.exe`, Painel/Pátio com Postgres real,
  telas densas em 1366×768 — em `docs/CORRECOES-PENDENTES.md`; card "Motos prontas" do Painel conta só READY.

## 6. Votos (Modo B — revisão do PR)
Commit revisado: 4ff2354a35904297d3fef9e99838c4580654ae51

| Diretor | Voto | Motivo / evidência |
|---|---|---|
| diretor-tecnico | APROVA | veto do ciclo 1 resolvido com função pura + 4 testes; vitest 16/16 e tsc ok; CI verde |
| diretor-produto | APROVA | primeiro acesso nunca fica sem botão; aviso claro; Concluído em Pronto |
| produtor | APROVA | delta limitado a 5 arquivos; pendências registradas; CI verde no head |

**Veredito final:** APROVADO
