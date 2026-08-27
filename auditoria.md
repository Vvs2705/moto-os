# Auditoria completa — Caio Motos (offline-first)

Data: 2026-08-24 · Branch: `claude/orquestrador-ativacao-continuidade-ee1402`

Auditoria multiagente em 4 raias paralelas (só leitura) + correções aplicadas por mim (coordenador),
seguindo o portão de segurança do ORQUESTRADOR. Cobertura: segurança/login, backend/sync/domínio,
desktop/frontend/i18n, banco/Prisma/migrações.

## Veredito

Sistema **sólido e pronto para o deploy single-tenant do Caio**. Nenhum achado CRÍTICO. Os problemas
reais eram: corridas de concorrência que só aparecem com 2+ balcões sincronizando ao mesmo tempo
(estoque negativo, caixa duplicado), um vazamento de segregação de função na venda de balcão, e
acabamentos de UI (inglês visível num ponto, texto invisível no tema escuro, disciplina de input).
**Tudo isso foi corrigido nesta rodada.** O que ficou é dívida de baixo risco, listada no fim.

Validação final: **123 testes unitários passando**, `tsc --noEmit` limpo na raiz e no desktop, build
do frontend limpo. (E2E contra Postgres e a aplicação da migração Prisma de caixa ficaram pendentes —
o Docker Desktop caiu durante a auditoria; ver "Pendências de ambiente".)

---

## Correções aplicadas

### Segurança

- **[MÉDIO] Venda de balcão fechava dinheiro sob permissão só de estoque.** O handler `PartSaleCreated`
  cria pagamento + movimento de caixa, mas o gate RBAC exigia só `inventory` — um perfil `STOCK`
  (só estoque) conseguia lançar pagamento e mexer no caixa, operações que a matriz reserva a `finance`/
  `cash`. Corrigido: o evento passou a exigir permissão de **`cash`** (`lib/sync/apply-event.ts`), já
  que a venda movimenta a gaveta. OWNER/MANAGER/FINANCE continuam alcançando; STOCK e MECHANIC não.

- **Confirmadas íntegras (12 correções anteriores):** SESSION_SECRET com fail-fast em produção +
  rejeição dos valores públicos do repo; mídia privada atrás de rota autenticada por tenant; RBAC no
  `/sync/push`; autoria dos eventos por `ctx.userId` (não pelo payload); rate limit por IP não-forjável
  (último salto do XFF) + poda; portal por CPF com 404 não-enumerável e sem vazar observação do
  mecânico/custo/margem/telefone/endereço; PBKDF2 600k; CSP do desktop restrita; `assertOwned`
  cross-tenant; seed com guarda de produção; login web no matcher do rate limit; `assertSecureApiBaseUrl`
  (https obrigatório fora do loopback). Nenhum `.env` versionado, nenhum segredo commitado, nenhum log
  de senha/token/CPF, nenhuma injeção de SQL (tudo parametrizado, inclusive o `sql_transaction` Rust).

### Banco / concorrência (risco de dado com 2+ dispositivos)

- **[MÉDIO] Estoque podia ficar negativo sob push simultâneo.** A guarda "não vende o que não existe"
  somava o saldo DEPOIS do insert, mas sob READ COMMITTED duas transações concorrentes não veem o
  movimento não-commitado uma da outra — ambas passavam e o saldo ficava negativo. Corrigido:
  `SELECT ... FOR UPDATE` na linha do produto antes de somar, nos dois handlers de saída
  (`StockMovementCreated` e `PartSaleCreated`) — serializa por produto.

- **[MÉDIO] Dois caixas abertos ao mesmo tempo.** "Um caixa aberto por organização" era só um
  `findFirst` em código (mesma corrida). Corrigido com **índice único parcial** garantido pelo banco,
  nos dois lados: Prisma (`prisma/migrations/20260824130000_cash_single_open`) e SQLite local
  (migração v11 `cash-single-open`). Agora o banco recusa o segundo caixa aberto.

### Desktop / UI

- **[ALTO] Inglês visível no histórico da OS.** O "Histórico desta OS" imprimia `OPEN → IN_PROGRESS`
  cru. Corrigido para passar por `statusLabel` (`WorkOrdersPage.tsx`) — agora "Aberta → Em serviço".

- **[ALTO] Texto invisível no tema escuro (irmão do bug do card de OS).** Os alertas do Painel
  ("Precisa de você") eram `<button>` sem `color`, usando o preto padrão do navegador — some no dark.
  Corrigido na **raiz**: `button { color: inherit; }` no reset do `styles.css`, o que mata a classe
  inteira do bug de uma vez (os botões estilizados definem cor própria e não são afetados).

- **[MÉDIO] Disciplina de input faltando em quantidade.** Os campos de quantidade do orçamento e do
  consumo de peça na OS aceitavam texto livre. Corrigido com `decimalInput` (só dígitos + vírgula).

- **[MÉDIO] `key` por índice no orçamento.** Os itens editáveis usavam `key={i}`; remover um item do
  meio remapeava os inputs controlados. Corrigido: cada item ganhou `id` estável (`key={item.id}`).

- **[BAIXO] Máscara de dinheiro no preenchimento.** Editar/revisar valor mostrava `1234,56` (sem ponto
  de milhar) até o operador digitar. Corrigido: o prefill usa a mesma `moneyMask` da digitação
  (Inventory e Quotes), formato idêntico.

- **[BAIXO] Lançar caixa vazio.** O botão "Lançar" do caixa criava movimento de R$ 0,00 com o campo
  vazio. Corrigido com guarda (`if (!movement.amount) return`).

### Financeiro

- **[BAIXO] Custo de peças contava estornos.** O KPI "Custo de peças" somava também movimentos
  estornados. Corrigido: a query exclui movimentos compensados nos dois sentidos.

### Cobertura de teste adicionada

- `moneyMask` + `parseCents` (caminho de dinheiro) — casam do jeito certo.
- Pagar uma **despesa (PAYABLE)** com categoria COMISSAO — caminho novo do controle de saída, antes
  só testado com conta a receber.

---

## O que NÃO foi corrigido (dívida consciente, baixo risco)

- **id divergente de itens-filho** (QuoteItem/WorkOrderItem/PartSaleItem geram ids diferentes em cada
  dispositivo/servidor). Hoje inofensivo — item é value-object endereçado por (quote_id, versão)/
  (work_order_id) e a idempotência vem do `sync_inbox`/cursor. Vira problema só se o inbox for perdido/
  restaurado para ponto anterior (re-pull duplicaria itens). Ação recomendada no runbook de restore:
  restaurar o SQLite para ponto anterior ao cursor exige resetar o cursor, nunca re-puxar sobre inbox
  truncado. Conserto definitivo (futuro): derivar o id do filho de forma determinística (`parentId:idx`).

- **Observação do mecânico é last-write-wins no servidor** (o `WorkOrder` não tem `syncVersion` no
  Prisma; o pull local até checa versão). Aceitável: dado interno, concorrência rara. Já marcado
  `ponytail` no código. Futuro: `WorkOrder.syncVersion` + guarda no handler se importar.

- **Rate limit em memória por instância** (single-instance hoje). Vira store compartilhado (Redis) ao
  rodar múltiplas instâncias. Sem lockout por conta (só por IP). Aceitável no MVP.

- **6 `high` no `npm audit`** (`sharp`/`postcss`/cadeia do `next`/`prisma`) — **não alcançáveis** em
  runtime (`next/image` não é usado; `sharp` não processa upload). Correção exige `next@16` (breaking):
  agendar como tarefa própria, não bloqueia.

- **Pagar despesa em dinheiro não mexe no caixa físico** (financeiro ≠ gaveta, separação deliberada).
  Se o Caio paga fornecedor/comissão com o dinheiro do caixa, precisa lançar a saída no Caixa também.
  Decisão de produto — confirmar com o dono se deve integrar.

- **Comissão automática por mecânico** — mantida manual de propósito (o Caio é o único mecânico +
  assistentes). Roadmap para empresas maiores já registrado em `memoria.md` e comentado no `FinancePage`.

- **SQLite local em claro** (sem SQLCipher) — risco estrutural de LGPD, não bug de linha. Decisão do
  dono: cifrar vs. aceitar (o banco já está em claro na máquina; a proteção é o ACL do Windows).

- **`Customer.birthDate`, `Product.maxStock`** existem no servidor mas nenhum evento os carrega — sempre
  NULL para dados offline. Não são load-bearing; só limpar ou passar a sincronizar quando alguém usar.

---

## Pendências de ambiente (não são bugs — o Docker caiu durante a auditoria)

O Docker Desktop parou no meio da auditoria, então dois passos que exigem o Postgres real ficaram
pendentes. Nenhum toca o código; rodar quando o Docker voltar:

1. Aplicar a migração de caixa único no banco real:
   ```bash
   DATABASE_URL="postgresql://postgres:postgres@localhost:5433/caio_motos?schema=public" npx prisma migrate deploy
   ```
2. Rodar a bateria E2E de regressão (precisa do `next dev -p 3000` no ar):
   ```bash
   DATABASE_URL="postgresql://postgres:postgres@localhost:5433/caio_motos?schema=public" E2E_BASE_URL="http://localhost:3000" npx vitest --run --config vitest.e2e.config.mts
   ```
   (Se algum caixa antigo tiver ficado aberto na org demo de execuções anteriores, feche antes:
   `UPDATE "CashSession" SET "closedAt"=now() WHERE "closedAt" IS NULL;` — do contrário o índice novo
   e o guard de caixa único rejeitam a abertura de caixa do teste, como esperado.)

A migração local v11 já é exercitada pelos 123 testes unitários (o `initializeLocalDatabase` roda todas
as migrações no `node:sqlite` a cada teste), então a validade do SQL do índice parcial está confirmada.

---

## Validação executada nesta rodada

| Verificação | Resultado |
|---|---|
| `npx vitest --run` (unit) | **123 passando** (era 121; +2 de cobertura nova) |
| `npx tsc --noEmit` (raiz) | limpo |
| `npx tsc --noEmit` (apps/desktop) | limpo |
| `npx vite build` (desktop) | limpo |
| E2E contra Postgres | **pendente** (Docker fora — ver acima) |
| `prisma migrate deploy` (caixa único) | **pendente** (Docker fora — ver acima) |

## Arquivos tocados nas correções

`lib/sync/apply-event.ts` (RBAC venda + FOR UPDATE nos 2 handlers de estoque),
`prisma/migrations/20260824130000_cash_single_open/migration.sql` (novo),
`packages/database-local/src/migrations.ts` (v11 caixa único),
`apps/desktop/src/styles.css` (button color inherit),
`apps/desktop/src/pages/WorkOrdersPage.tsx` (histórico PT + consumo decimalInput),
`apps/desktop/src/pages/QuotesPage.tsx` (quantidade decimalInput + key estável + prefill moneyMask),
`apps/desktop/src/pages/InventoryPage.tsx` (prefill moneyMask),
`apps/desktop/src/pages/CashPage.tsx` (guarda de valor vazio),
`apps/desktop/src/pages/FinancePage.tsx` (COGS exclui estornos),
`apps/desktop/src/input-discipline.test.ts` (teste moneyMask),
`packages/database-local/src/finance-cash.test.ts` (teste pagar despesa),
`lib/sync/apply-event.server.test.ts` e `part-nature.server.test.ts` (mock suporta `$executeRaw`).

## Agentes participantes

Coordenador (ORQUESTRADOR) + 4 auditores em paralelo: Segurança/LGPD (security-review estágio 1),
Code Reviewer Enterprise (backend/sync/domínio), Frontend Enterprise (desktop/i18n), DBA PostgreSQL
(banco/Prisma/migrações). O estágio 2 (strix-review, pentest ativo com PoC) não foi executado: exige
alvo de produção no ar e o ambiente local estava sem o Docker; os achados que pediriam PoC foram
todos de leitura conclusiva (RBAC, concorrência) e já corrigidos.
