# Correções pendentes — código, funções e atividades (Moto-OS)

Lista de trabalho deixada pelo redesign de nov/2026 (branch `redesign/login-e-layout`, commit `ca7b194`).
Cada item diz **onde**, **o problema**, **o que fazer** e **como provar que ficou certo**.
Marque `[x]` ao concluir e anote o commit.

---

## 1. Login offline trava quando o Windows acusa "sem internet" por engano  — PRIORIDADE ALTA

- **Onde:** `apps/desktop/src/App.tsx`. O hook `useOnline` fica nas linhas ~39–49, e a regra dos botões em `primaryMode`/`secondaryMode` nas ~213–217 e ~323–331.
- **Problema:** `navigator.onLine` só diz se a placa de rede está ativa. Ele não diz se o servidor responde.
  - Hoje, com `onLine === false` e sem acesso salvo neste computador (`stored === null`), o botão principal fica **desabilitado** até chegar o evento `online`.
  - Com VPN, portal cativo (Wi-Fi de hotel ou posto) ou um falso negativo do WebView2, quem tenta entrar pela primeira vez fica preso sem saída.
- **Já feito no PR #37 (veto do Conselho):** passo 1 abaixo. Sem internet e sem acesso salvo, o principal agora é "Tentar mesmo assim" (login online), nunca desabilitado. Faltam os passos 2 e 3 e o teste.
- **O que fazer:**
  1. ~~Nunca deixar o primeiro acesso sem botão.~~ Com `stored === null` e `onLine === false`, mostrar **"Tentar mesmo assim"**, que chama o login online normal e mostra o erro real se falhar.
  2. Melhor ainda: trocar o sinal de conexão por um teste real. Fazer um `fetch` leve com timeout de ~3 s no servidor configurado (`apiBaseUrl`), por exemplo numa rota de saúde, se existir. Repetir ao voltar o foco da janela e no evento `online`. A pílula "conectado / sem internet" passa a refletir esse resultado.
  3. Não alterar `auth.ts` (`loginOnline`/`loginOffline`). A correção é só na decisão de qual botão mostrar.
- **Como provar:**
  - Teste unitário da função que decide os botões, extraída para uma função pura: `(online, stored) → {primário, secundário, desabilitado}`. Precisa cobrir os 4 casos.
  - No `tauri dev`: desligar a rede e apagar o acesso salvo. O botão "Tentar mesmo assim" tem que aparecer e mostrar o erro do servidor.

## 2. Ver Painel e Pátio da web com banco de verdade

- **Onde:** `app/page.tsx` (Painel) e `app/yard/page.tsx` (Pátio em 5 colunas).
- **Problema:** as duas telas só foram validadas por tipos e build. O Postgres local (porta 5433) não estava ligado.
- **O que fazer:**
  1. Subir o banco (`caio-motos-db-1`).
  2. Rodar `next dev -p 3000` com `DATABASE_URL` inline.
  3. Conferir no Painel os destaques "Motos prontas" e "Orçamentos pendentes" e se os botões respeitam a permissão do papel.
  4. Conferir no Pátio o agrupamento dos 11 status em 5 colunas, os contadores e o chip do status detalhado.
  5. Testar com papéis diferentes, incluindo um sem `finance`.
- **Como provar:** fazer screenshot das duas telas e rodar o e2e existente.

## 3. Testar o app instalado (`.exe`)

- **Onde:** `apps/desktop`.
- **Problema:** o login novo foi visto num navegador que simulava o Tauri. O app real ainda não foi testado.
- **O que fazer:** testar com `npm run tauri dev` e depois `tauri build`. Conferir:
  - Fontes Barlow carregando sem internet (CSP `default-src 'self'`).
  - Login online, login offline e 2FA.
  - Tema claro e escuro.
  - A tela "Abrindo banco local…", que nunca foi vista renderizada.

## 4. Telas densas do app offline depois da fonte maior

- **Onde:** `apps/desktop/src/pages/InventoryPage.tsx`, `PosPage.tsx`, `FinancePage.tsx`, `ReportsPage.tsx`, `CashPage.tsx`, `QuotesPage.tsx`, `VehiclesPage.tsx` e `Receipt.tsx`.
- **Problema:** o corpo do texto passou para 14,5px e os `.input-w-*` ficaram mais largos. Linhas de formulário e tabelas podem quebrar ou apertar.
- **O que fazer:** revisar cada tela em 1366×768 (notebook comum de oficina) e ajustar só o CSS. Conferir também se o comprovante (`Receipt.tsx`) continua cabendo na impressão.

## 5. Cores fixas que destoam do tema escuro (web)

- **Onde:** `app/settings/portal/page.tsx:25`, com `style={{ background: "#fee", color: "#a00" }}`.
- **O que fazer:**
  1. Trocar por `className="alert"` ou pelo padrão `.badge.danger` de `app/globals.css`.
  2. Procurar outros `style={{ ... "#` em `app/**` e trocar pelos tokens.

## 6. Pasta central do projeto desatualizada

- **Onde:** `C:\Users\VINICIUS\Videos\MEUS PROJETOS\caio-motos-mvp-offline-first`, que o CLAUDE.md define como pasta central.
- **Problema:**
  - A pasta está 22 commits atrás de `origin/main`.
  - Tem dezenas de arquivos apagados sem commit (rotas `app/api/**`, ícones do Tauri…).
  - O redesign foi feito numa cópia limpa em `MEUS PROJETOS\moto-os`.
- **O que fazer:**
  1. O dono decide se aquelas exclusões eram intencionais. Se não eram, `git restore .` naquela pasta, depois de olhar.
  2. Depois `git pull --ff-only`.
  3. Por último, trazer a branch `redesign/login-e-layout`.
  4. Só então apagar a cópia `moto-os` (depois de confirmar que está 100% contida).

## 7. Acessibilidade e desempenho

- **O que fazer:** rodar axe e Lighthouse no `/login` web e nas telas de login/painel do desktop. O contraste AA foi ajustado por cálculo, sem medição automática.
