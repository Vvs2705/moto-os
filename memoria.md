# Memoria do Projeto - Caio Motos Offline-First

Este arquivo e o checkpoint vivo do projeto. A cada stack ou fase concluida, atualizar:

1. o que foi feito;
2. como foi feito;
3. por que foi feito;
4. validacoes executadas;
5. onde estamos agora;
6. o que falta fazer em seguida.

## Regra de continuidade

- Antes de iniciar uma nova stack/fase, ler este arquivo.
- Ao finalizar uma stack/fase, atualizar este arquivo antes de seguir.
- Se houver commit, registrar hash, branch e remoto.
- Se houver validacao, registrar o comando e o resultado.
- Se houver bloqueio, registrar o motivo e a proxima acao objetiva.

## Historico executado

### 2026-08-23 - Leitura inicial e diagnostico

**O que foi feito**

- Lido `CHATGPT_OFFLINE_FIRST_PROMPT.md`.
- Lido `README.md`.
- Inspecionada a estrutura do projeto.
- Inspecionado `package.json`.
- Inspecionado `prisma/schema.prisma`.
- Inspecionadas as Server Actions em `app/actions.ts`.
- Inspecionadas regras de sessao/RBAC em `lib/session.ts`.
- Inspecionada maquina de estados de OS em `lib/workflow.ts`.
- Inspecionados estoque, auditoria, banco e formatacao em `lib/`.
- Inspecionadas paginas principais em `app/`.
- Confirmado que o projeto ainda nao era um repositorio Git.

**Como foi feito**

- Leitura direta dos arquivos locais do checkout.
- Validacao do estado Git com `git status --short --branch` e `git log --oneline -5`.
- Verificacao da CLI do GitHub com `gh --version` e `gh auth status`.

**Por que foi feito**

- O prompt oficial exige ler o repositorio antes de alterar arquivos.
- A nova direcao do produto e desktop instalavel, hibrido e offline-first.
- Era necessario separar o que ja existe do que precisa migrar para local-first.

**Conclusoes**

- O MVP atual e uma aplicacao Next.js/React/TypeScript com Prisma e PostgreSQL.
- As regras criticas estao acopladas a Server Actions e Prisma.
- O app atual funciona como web-first; ainda nao existe Tauri, SQLite local, device identity, outbox ou sync incremental.
- Ha logica reaproveitavel: RBAC, workflow de OS, estoque por ledger, aprovacao de orcamento, reserva/consumo de pecas, caixa e auditoria.

### 2026-08-23 - Fase 1: plano de migracao offline-first

**O que foi feito**

- Criado `docs/offline-first-migration-plan.md`.

**Como foi feito**

- O documento mapeia estado atual, stack, modulos funcionais, dependencias online, regras reutilizaveis, mudancas obrigatorias, estrategia de migracao, sequencia P0, criterios de aceite e riscos.

**Por que foi feito**

- O prompt oficial exige criar `/docs/offline-first-migration-plan.md` antes de iniciar a Fase 2.
- O plano evita reescrita destrutiva e define a migracao gradual para desktop/offline-first.

**Validacao**

- Documento criado e depois incluido no commit base.

### 2026-08-23 - Git local, validacao e repositorio GitHub

**O que foi feito**

- Inicializado Git local na branch `main`.
- Executado `npm install`, gerando `package-lock.json`.
- Executado `npx prisma generate`.
- Corrigido erro de TypeScript em `app/actions.ts`.
- Atualizado `.gitignore` para ignorar `tsconfig.tsbuildinfo`.
- Criado commit base.
- Criado repositorio privado no GitHub.
- Enviado `main` para o remoto.

**Como foi feito**

- `git init -b main`.
- `npm install`.
- `npx prisma generate`.
- `npx tsc --noEmit`.
- `npm run build`.
- Correcao minima: criada lista tipada `approvableQuoteStatuses: QuoteStatus[]` para evitar erro de inferencia no `includes`.
- `git add .`.
- `git commit -m "chore: initial offline-first mvp baseline"`.
- `gh repo create Vvs2705/caio-motos-mvp-offline-first --private --source . --remote origin --push`.

**Por que foi feito**

- O usuario pediu historico de versionamento no GitHub.
- O commit base registra o estado atual antes de iniciar a migracao desktop/offline-first.
- A correcao de TypeScript era necessaria para o build ficar verde.

**Validacao**

- `npx tsc --noEmit`: passou.
- `npm run build`: passou.
- Build gerou aviso de `outputFileTracingRoot` porque existe outro `package-lock.json` em `C:\Users\VINICIUS`.
- `npm audit --omit=dev`: encontrou 6 vulnerabilidades altas vindas de Prisma/Next/PostCSS/Sharp; nao foi aplicado `audit fix --force` porque faria alteracoes potencialmente breaking.

**Commit**

- Branch local: `main`.
- Commit: `c25f55e chore: initial offline-first mvp baseline`.
- Remoto: `https://github.com/Vvs2705/caio-motos-mvp-offline-first.git`.
- Repositorio GitHub: `Vvs2705/caio-motos-mvp-offline-first`.

### 2026-08-23 - Inicio da Fase 2: fundacao desktop/offline

**O que foi feito**

- Criada branch `phase-2-desktop-offline-foundation`.
- Criado plano de implementacao em `docs/superpowers/plans/2026-08-23-phase-2-desktop-offline-foundation.md`.

**Como foi feito**

- `git checkout -b phase-2-desktop-offline-foundation`.
- Plano dividido em tarefas:
  - pacote de dominio puro;
  - contrato de sync/outbox;
  - contrato de identidade de dispositivo;
  - ponto de decisao para scaffold Tauri.

**Por que foi feito**

- A Fase 2 precisa comecar por fundacao testavel antes de Tauri/SQLite.
- Regras criticas devem sair do acoplamento Next/Prisma antes de serem usadas no desktop.
- A migracao precisa preservar o MVP atual sem reescrever tudo do zero.

**Validacao**

- Ainda nao concluida nesta fase.
- O plano esta criado, mas ainda nao commitado.

### 2026-08-23 - Fase 2 / Stack 1: dominio compartilhado

**O que foi feito**

- Instalado Vitest como test runner.
- Adicionado script `npm test`.
- Criado pacote `packages/domain`.
- Criados testes para:
  - transicoes de ordem de servico;
  - RBAC;
  - disponibilidade de estoque por movimentos menos reservas.
- Criadas regras puras em:
  - `packages/domain/src/work-order.ts`;
  - `packages/domain/src/rbac.ts`;
  - `packages/domain/src/stock.ts`;
  - `packages/domain/src/index.ts`.
- Atualizado `lib/workflow.ts` para reaproveitar `workOrderTransitions` e `canTransitionWorkOrder` do dominio compartilhado.

**Como foi feito**

- Primeiro foram criados testes RED em `packages/domain/src/*.test.ts`.
- O primeiro comando com glob `packages/domain/src/*.test.ts` nao encontrou testes no Windows porque o filtro foi passado literalmente.
- O comando correto usado foi `npm test -- --run packages/domain/src`.
- RED confirmado: os testes falharam por ausencia dos modulos `./rbac`, `./stock` e `./work-order`.
- Depois foi implementado o minimo para os testes passarem.
- Ao rodar typecheck, apareceu erro de tipagem no RBAC porque `PermissionValue[] | ["*"]` fazia `includes` virar `never`.
- Corrigido o tipo para `Array<PermissionValue | "*">`.

**Por que foi feito**

- As regras criticas precisam ser compartilhadas pelo app web atual, pelo futuro desktop Tauri e pela futura API de sync.
- Importar enums Prisma no desktop/local criaria acoplamento indevido com PostgreSQL/Prisma.
- A extracao reduz duplicacao e prepara a migracao offline-first sem reescrever o MVP.

**Validacao**

- `npm test -- --run packages/domain/src`: passou, 3 arquivos e 7 testes.
- `npx tsc --noEmit`: passou.
- `npm run build`: passou.
- O aviso de `outputFileTracingRoot` do Next continua existindo e ainda nao bloqueia.

**Status da stack**

- Stack 1 da Fase 2 concluida.
- Commit: `a20c1be feat: extract shared domain rules`.
- Proximo passo: commit da stack e inicio da Stack 2 (`packages/sync` / outbox contract).

### 2026-08-23 - Fase 2 / Stack 2: contrato sync/outbox

**O que foi feito**

- Criado pacote `packages/sync`.
- Criado catalogo de eventos sincronizaveis em `packages/sync/src/events.ts`.
- Criado contrato puro de outbox em `packages/sync/src/outbox.ts`.
- Criado export central em `packages/sync/src/index.ts`.
- Criados testes para:
  - eventos criticos P0;
  - criacao de evento pendente;
  - UUID de evento;
  - `organizationId`;
  - `deviceId`;
  - payload;
  - `attempts = 0`;
  - `status = PENDING`;
  - `lastError = null`;
  - `syncedAt = null`;
  - chave idempotente `device_id:event_id`.

**Como foi feito**

- Primeiro foram criados testes RED em `packages/sync/src/*.test.ts`.
- RED confirmado com `npm test -- --run packages/sync/src`: falha por ausencia de `./events` e `./outbox`.
- Depois foi criada a implementacao minima:
  - `syncEventTypes`;
  - `SyncEventType`;
  - `OutboxOperation`;
  - `OutboxStatus`;
  - `OutboxEvent`;
  - `CreateOutboxEventInput`;
  - `makeIdempotencyKey`;
  - `createOutboxEvent`.

**Por que foi feito**

- O offline-first exige que toda acao local concluida entre em uma fila persistente de sincronizacao.
- Antes de criar SQLite/Tauri, precisamos de um contrato de eventos e idempotencia que possa ser usado pelo banco local e pela API cloud.
- A chave `device_id:event_id` e a base para reenvio seguro sem duplicar pagamentos, estoque, caixa, financeiro e auditoria.

**Validacao**

- `npm test -- --run packages/sync/src`: passou, 2 arquivos e 3 testes.
- `npm test -- --run packages`: passou, 5 arquivos e 10 testes.
- `npx tsc --noEmit`: passou.
- `npm run build`: passou.
- O aviso de `outputFileTracingRoot` do Next continua existindo e ainda nao bloqueia.

**Status da stack**

- Stack 2 da Fase 2 concluida localmente.
- Commit: `2e86674 feat: add sync outbox contract`.
- Proximo passo: commit da Stack 2 e inicio da Stack 3 (`packages/device` / identidade de dispositivo).

### 2026-08-23 - Fase 2 / Stack 3: identidade de dispositivo

**O que foi feito**

- Criado pacote `packages/device`.
- Criado contrato `DeviceRecord`.
- Criada funcao `createDeviceRecord`.
- Criado export central em `packages/device/src/index.ts`.
- Criado teste para:
  - UUID do dispositivo;
  - `organizationId`;
  - nome do dispositivo;
  - plataforma;
  - versao do app;
  - `lastSeenAt`;
  - `createdAt`;
  - `revokedAt = null`.

**Como foi feito**

- Primeiro foi criado teste RED em `packages/device/src/device.test.ts`.
- RED confirmado com `npm test -- --run packages/device/src`: falha por ausencia de `./device`.
- Depois foi criada a implementacao minima com `randomUUID()` e timestamp ISO.

**Por que foi feito**

- Cada instalacao desktop precisa ter uma identidade persistente para compor eventos da outbox, idempotencia, auditoria e revogacao futura.
- O contrato puro permite implementar depois a persistencia real em SQLite/Tauri sem prender a regra ao banco ou ao runtime.

**Validacao**

- `npm test -- --run packages/device/src`: passou, 1 arquivo e 1 teste.
- `npm test -- --run packages`: passou, 6 arquivos e 11 testes.
- `npx tsc --noEmit`: passou.
- `npm run build`: passou.
- O aviso de `outputFileTracingRoot` do Next continua existindo e ainda nao bloqueia.

**Status da stack**

- Stack 3 da Fase 2 concluida localmente.
- Commit: `0f6246a feat: add device identity contract`.
- Proximo passo: commit da Stack 3 e decisao da Stack 4: scaffold Tauri/SQLite.

### 2026-08-23 - Fase 2 / Stack 4: prerequisitos Tauri verificados

**O que foi feito**

- Verificada a documentacao oficial atual do Tauri v2 para criacao de projeto, prerequisitos Windows e instalador Windows.
- Checado ambiente local para Rust, Cargo e MSVC.

**Como foi feito**

- Consulta a documentacao oficial do Tauri v2:
  - `https://v2.tauri.app/start/prerequisites/`;
  - `https://v2.tauri.app/start/create-project/`;
  - `https://v2.tauri.app/distribute/windows-installer/`.
- Comandos locais executados:
  - `rustc --version`;
  - `cargo --version`;
  - `where cl`;
  - `winget --version`;
  - `Get-Command cl -ErrorAction SilentlyContinue`.

**Por que foi feito**

- O plano exige verificar requisitos atuais do Tauri antes de adicionar dependencias.
- Nao podemos afirmar que o desktop/instalador esta validado sem toolchain Rust/MSVC funcionando.

**Resultado**

- `winget` existe: `v1.29.290`.
- `rustc` nao esta instalado/disponivel no PATH.
- `cargo` nao esta instalado/disponivel no PATH.
- `cl`/MSVC nao esta disponivel no PATH.
- WebView2 normalmente ja vem no Windows 10 1803+ segundo a documentacao, mas ainda nao foi validado por build Tauri.

**Status da stack**

- Stack 4 esta bloqueada para build/instalador por falta de prerequisitos locais.
- Comandos provaveis para destravar:

```powershell
winget install --id Rustlang.Rustup -e
winget install --id Microsoft.VisualStudio.2022.BuildTools -e
```

- Durante a instalacao do Visual Studio Build Tools, selecionar `Desktop development with C++`.
- Depois de instalar, abrir novo terminal e validar:

```powershell
rustc --version
cargo --version
cl
```

- Proximo passo tecnico enquanto isso: seguir com SQLite schema/migracoes locais em TypeScript puro, ou instalar prerequisitos e entao criar `apps/desktop`.

### 2026-08-23 - Fase 2 / Stack 5: schema SQLite local minimo

**O que foi feito**

- Criado pacote `packages/database-local`.
- Criado `localDatabaseSchema` com tabelas iniciais:
  - `devices`;
  - `sync_outbox`;
  - `customers`.
- Criados indices para outbox pendente e consultas/sync de clientes.
- Criado teste com SQLite em memoria usando `node:sqlite`.

**Como foi feito**

- Primeiro foi verificado que o Node local disponibiliza `node:sqlite` com `DatabaseSync`.
- Criado teste RED em `packages/database-local/src/schema.test.ts`.
- RED confirmado com `npm test -- --run packages/database-local/src`: falha por ausencia de `./schema`.
- Implementado SQL minimo em `packages/database-local/src/schema.ts`.
- Criado export em `packages/database-local/src/index.ts`.

**Por que foi feito**

- Como Tauri build esta bloqueado por falta de Rust/Cargo/MSVC, a melhor continuidade e preparar a persistencia local SQLite em TypeScript puro.
- O banco local e a fonte persistente real do offline-first, nao cache.
- `devices`, `sync_outbox` e `customers` sao a base para salvar localmente e sincronizar depois.

**Validacao**

- `npm test -- --run packages/database-local/src`: passou, 1 arquivo e 1 teste.
- `npm test -- --run packages`: passou, 7 arquivos e 12 testes.
- `npx tsc --noEmit`: passou.
- `npm run build`: passou.
- O aviso de `outputFileTracingRoot` do Next continua existindo e ainda nao bloqueia.

**Status da stack**

- Stack 5 da Fase 2 concluida localmente.
- Commit: `6b59873 feat: add local sqlite schema foundation`.
- Depois disso, proxima stack recomendada: expandir schema SQLite para motos/produtos/checklist/orcamentos/OS ou instalar prerequisitos Tauri para criar `apps/desktop`.

### 2026-08-23 - Fase 2 / Stack 4 (conclusao): scaffold Tauri + bootstrap SQLite + instalador

**O que foi feito**

- Instalados Rust 1.98 (rustup) e Visual Studio Build Tools (MSVC 14.44, Windows SDK 10.0.26100).
- Criado `apps/desktop` (Vite 8 + React 19 + TypeScript strict) com `src-tauri` (Tauri 2.11 + `tauri-plugin-sql` sqlite).
- Criado `packages/database-local/src/bootstrap.ts` com `LocalDbExecutor`, `initializeLocalDatabase` e `ensureDeviceId`.
- Adicionada tabela `app_settings` ao schema local; `device_id` persistido nela antes do vinculo ao tenant.
- `packages/device` e `packages/sync` passaram a usar `globalThis.crypto.randomUUID()` (roda no Node e no WebView).
- Root `tsconfig.json` exclui `apps` (desktop tem typecheck proprio).
- Icones gerados com `npx tauri icon` a partir de `src-tauri/icon-source.svg`.
- Capability minima (`core:default`, `sql:default`, `sql:allow-execute`) e CSP restrita.
- Docs: `docs/offline-first-migration-plan.md` (Marco 5) documenta comandos, diretorio de dados e decisoes.

**Como foi feito**

- RED: `packages/database-local/src/bootstrap.test.ts` (schema + device_id persistente entre "reinicios").
- GREEN: implementacao minima; `npm test -- --run packages` = 8 arquivos, 13 testes.
- `cd apps/desktop && npm install && npm run typecheck && npx vite build`.
- `npx tauri build` (primeiro build Rust ~4 min).

**Por que foi feito**

- Tauri era o bloqueio da Fase 2; com o toolchain instalado, o desktop passa a consumir os pacotes compartilhados sem duplicar regras.
- O bootstrap abstrai o executor SQL para a mesma logica rodar em `node:sqlite` (teste) e `@tauri-apps/plugin-sql` (desktop).
- `device_id` precisa existir antes do primeiro login; a linha em `devices` (com `organization_id`) sera criada no login online.

**Validacao**

- `npm test -- --run packages`: 13 testes passaram.
- `npx tsc --noEmit` (raiz): passou. `npm run build` (Next): passou.
- `apps/desktop`: `npm run typecheck` passou; `vite build` passou.
- `npx tauri build`: passou; gerou `apps/desktop/src-tauri/target/release/bundle/nsis/CaioMotos_0.1.0_x64-setup.exe` (2.9 MB).
- Runtime: executado `caio-motos-desktop.exe`; criado `%APPDATA%/br.com.caiomotos.desktop/oficina.db` com tabelas `app_settings, customers, devices, sync_outbox`; `device_id` identico apos segundo start (persistencia confirmada).
- Instalador ainda NAO foi executado/instalado de ponta a ponta (apenas gerado).

**Status da stack**

- Stack 4 concluida. Commit: `ca39fb2 feat: add tauri desktop scaffold with local sqlite bootstrap`.
- Branch de trabalho: `claude/caio-motos-mvp-resume-318084` (worktree `.claude/worktrees/caio-motos-mvp-resume-318084`), baseada em `67b4bdd` de `phase-2-desktop-offline-foundation`.
- Proximo: Stack 6 - expandir schema SQLite (motos, produtos, checklist, orcamentos, OS) com estrategia de migracoes versionadas.

### 2026-08-23 - Fase 2 / Stack 6: migracoes versionadas + schema SQLite P0 completo

**O que foi feito**

- Criado `packages/database-local/src/migrations.ts` com `localMigrations` (v1 `foundation`, v2 `p0-entities`).
- `initializeLocalDatabase` agora cria `schema_migrations` e aplica apenas versoes pendentes, em ordem.
- Schema P0 completo: `vehicles`, `products`, `quotes`, `quote_items`, `work_orders`, `work_order_items`, `work_order_status_history`, `checklist_entries`, `stock_movements`, `stock_reservations`, `financial_accounts`, `payments`, `cash_sessions`, `cash_movements`, `audit_logs`, `media`.
- Entidades mutaveis: `version, sync_status, synced_at, device_id, created_by_device_id, deleted_at, created_at, updated_at`.
- Eventos imutaveis (ledger): sem `updated_at/deleted_at`; `stock_movements.compensates_movement_id`, `payments.reverses_payment_id`, `cash_movements.corrects_movement_id` para compensacao.
- Dinheiro em INTEGER centavos (`*_cents`); quantidades em INTEGER milesimos (`*_thousandths`).
- `media` guarda `local_path`, `remote_url`, `upload_status`.

**Como foi feito**

- RED: `migrations.test.ts` (idempotencia da aplicacao, tabelas P0, colunas de sync).
- GREEN: 15 testes em `npm test -- --run packages`.
- `npx tsc --noEmit` raiz OK; `apps/desktop` typecheck + `vite build` OK.
- `npx tauri build` OK; exe executado sobre o `oficina.db` v1 existente: `schema_migrations = [(1,foundation),(2,p0-entities)]`, 21 tabelas, `device_id` preservado.

**Por que foi feito**

- Fase 4 do prompt exige persistencia local de todas as entidades P0 e migracoes versionadas.
- Ledger imutavel + compensacao atende "nunca editar saldo", "nunca apagar pagamento", "caixa fechado nao editavel".
- Inteiros evitam erro de ponto flutuante em dinheiro/estoque no SQLite.

**Status da stack**

- Stack 6 concluida. Commit: `feat: add versioned local migrations with full p0 sqlite schema`.
- Proximo: Stack 7 - repositorio local de clientes (CRUD offline + outbox na mesma transacao) como padrao para as demais entidades.

### 2026-08-23 - Fase 2 / Stack 7: repositorio local de clientes + outbox transacional

**O que foi feito**

- `packages/database-local/src/transaction.ts`: `runAtomically` monta UM `execute` multi-statement `BEGIN; ...; COMMIT;` (pool do `tauri-plugin-sql` impede BEGIN/COMMIT em chamadas separadas).
- `packages/database-local/src/devices.ts`: `bindDeviceToOrganization` (upsert da linha `devices` com `organization_id`).
- `packages/database-local/src/customers.ts`: `createLocalCustomer` (cliente + evento `CustomerCreated` na outbox na mesma transacao) e `listLocalCustomers` (filtrado por tenant).
- `packages/database-local/test/executor.ts`: executor `node:sqlite` que distribui params entre statements, espelhando o sqlx.
- `packages/device`: `createDeviceRecord` inalterado; vinculo usa id de `app_settings`.
- Desktop: tela de vinculo provisorio da organizacao (`app_settings.organization_id`) + formulario/lista de clientes offline.
- `src-tauri` ganhou teste Rust (`cargo test`) pinando o comportamento do sqlx: params em ordem entre statements e rollback ao falhar.

**Validacao**

- `npm test -- --run packages`: 18 testes (atomicidade, isolamento de tenant, rollback).
- `npx tsc --noEmit` raiz OK; `apps/desktop` typecheck OK; `npx tauri build` OK.
- `cargo test --release` em `apps/desktop/src-tauri`: 1 passed.

**Decisoes**

- Vinculo de organizacao e provisorio (digitado) ate existir login online/offline (fase auth); nao envia nada para nuvem.
- Padrao para as proximas entidades: `create*` = linhas da entidade + outbox em `runAtomically`; `list*` sempre com `organization_id`.

**Status**

- Stack 7 concluida. Commit: `feat: add local customers repository with transactional outbox`.
- Proximo: Stack 8 - repositorios locais de motos e produtos (mesmo padrao), depois OS/orcamento.

### 2026-08-23 - Fase 2 / Stack 8: motos e produtos locais + writer generico

**O que foi feito**

- `packages/database-local/src/entity-write.ts`: `insertWithOutbox` (linha da entidade + evento na outbox em um unico execute atomico). Clientes refatorado para usa-lo.
- `vehicles.ts`: `createLocalVehicle` (FK para cliente, evento `VehicleCreated`) e `listLocalVehicles` (por tenant e opcionalmente por cliente).
- `products.ts`: `createLocalProduct` (valida centavos inteiros, `sku` unico por organizacao, evento `ProductCreated`) e `listLocalProducts`.
- `packages/sync`: adicionados `ProductCreated` e `ProductUpdated` ao catalogo.

**Validacao**

- `npm test -- --run packages`: 21 testes (FK de cliente inexistente rejeitada; sku duplicado rejeitado; float em centavos rejeitado; isolamento de tenant).
- `npx tsc --noEmit` raiz OK; `apps/desktop` typecheck OK.

**Status**

- Stack 8 concluida. Commit: `feat: add local vehicles and products repositories via shared outbox writer`.
- Proximo: Stack 9 - OS local (criacao, transicao de status com `packages/domain`, historico) e checklist.

### 2026-08-23 - Fase 2 / Stack 9: OS local + checklist

**O que foi feito**

- `entity-write.ts` generalizado: `kind: "entity" | "event"`, `id` pre-gerado, `extra` statements, `buildOutboxEvent`, `outboxInsert`, `runStatements`.
- `work-orders.ts`: `createLocalWorkOrder` (numero por dispositivo `OS-AAAA-XXXX-000001`, status `OPEN`, historico inicial e outbox `WorkOrderCreated` no mesmo batch), `changeLocalWorkOrderStatus` (transicao validada por `packages/domain`, update otimista por `version`, historico + outbox `WorkOrderStatusChanged` atomicos, deteccao de conflito), `getLocalWorkOrder`, `listLocalWorkOrders`, `listLocalWorkOrderHistory`.
- `checklists.ts`: `createLocalChecklistEntry` (evento imutavel `ChecklistCompleted`, payload JSON), `listLocalChecklistEntries`.

**Validacao**

- `npm test -- --run packages`: 25 testes (numeracao sequencial por device, transicao invalida bloqueada sem efeitos colaterais, tenant errado => not found, checklist persistido).
- `npx tsc --noEmit` raiz OK; desktop typecheck OK.

**Decisao**

- Numeracao offline e por dispositivo; numero oficial pode ser atribuido pelo servidor no sync mantendo o local como referencia.

**Status**

- Stack 9 concluida. Commit: `feat: add local work orders with domain-validated transitions and checklist events`.
- Proximo: Stack 10 - estoque local (movimentos imutaveis, reservas, consumo em OS, saldo via `packages/domain`).

### 2026-08-23 - Fase 2 / Stack 10: estoque local (ledger imutavel)

**O que foi feito**

- `stock.ts`: `createLocalStockMovement` (evento imutavel com sinal validado por tipo: PURCHASE/RETURN/WARRANTY positivos, WORK_ORDER_CONSUMPTION/POS_SALE/LOSS negativos; `compensates_movement_id` para correcoes), `reserveLocalStock` (`StockReserved`), `getLocalStockAvailability` (saldo = SUM(movimentos) - reservas ativas via `packages/domain`), `consumeLocalStockForWorkOrder` (espelha `consumePart` online: bloqueia estoque insuficiente, movimento negativo com custo do produto, libera reserva do orcamento).

**Validacao**

- `npm test -- --run packages`: 28 testes.
- `npx tsc --noEmit` raiz OK.

**Status**

- Stack 10 concluida. Commit: `feat: add local immutable stock ledger with reservations and work order consumption`.
- Proximo: Stack 11 - orcamentos locais (versoes, itens, aprovacao manual imutavel, reserva de pecas).

### 2026-08-23 - Fase 2 / Stack 11: orcamentos locais + aprovacao manual atomica

**O que foi feito**

- `work-orders.ts`: `buildWorkOrderCreateStatements` (OS + itens + historico como statements reutilizaveis; `createLocalWorkOrder` usa isso).
- `quotes.ts`: `createLocalQuote` (DRAFT, itens versao 1, total em centavos por `lineTotalCents`, custo unitario do produto, validacao cliente/moto/produto, numero `ORC-AAAA-XXXX-000001`), `getLocalQuote`, `listLocalQuotes`, `listLocalQuoteItems`, `approveLocalQuote` (UM batch: congela orcamento APPROVED + OS APPROVED com itens e historico + reservas de PART + conta a receber; payload `QuoteApproved` carrega ids derivados para replay idempotente no servidor; reaprovacao bloqueada).

**Validacao**

- `npm test -- --run packages`: 31 testes. `npx tsc --noEmit` raiz OK; desktop typecheck OK.

**Status**

- Stack 11 concluida. Commit: `feat: add local quotes with atomic manual approval creating work order, reservations and receivable`.
- Proximo: Stack 12 - financeiro e caixa locais (pagamento imutavel + estorno, sessao de caixa, movimentos, fechamento).

### 2026-08-23 - Fase 2 / Stack 12: financeiro e caixa locais + auditoria

**O que foi feito**

- `audit.ts`: `auditInsert` (statement de auditoria imutavel para compor batches) e `listLocalAuditLogs`.
- `finance.ts`: `createLocalFinancialAccount` (valida tipo/valor, audita), `receiveLocalPayment` (pagamento = evento imutavel em `payments`; conta vira PAID; auditoria; outbox `PaymentReceived`), `reverseLocalPayment` (estorno = pagamento negativo com `reverses_payment_id`; conta reabre; bloqueia estorno duplo/estorno de estorno; `PaymentReversed`), listagens.
- `cash.ts`: `openLocalCash` (um caixa aberto por organizacao; `CashOpened` + auditoria), `createLocalCashMovement` (so com caixa aberto, valor != 0, `CashMovementCreated`), `getLocalCashExpectedCents`, `closeLocalCash` (esperado/diferenca, `CashClosed` + auditoria; caixa fechado nao recebe movimentos).
- `packages/sync`: evento `FinancialAccountCreated`.

**Validacao**

- `npm test -- --run packages`: 34 testes. `npx tsc --noEmit` raiz OK; desktop typecheck OK.

**Status**

- Stack 12 concluida. Commit: `feat: add local finance (immutable payments with reversal) and cash sessions with audit`.
- Fase 4 (persistencia local) coberta para clientes, motos, produtos, checklist, orcamento, OS, estoque, financeiro, caixa e auditoria. Falta midia/fotos (Fase 8).
- Proximo: Stack 13 - servico de outbox (fila pendente, SYNCING/SYNCED/ERROR, retry com backoff, resumo para indicador).

### 2026-08-23 - Fase 2 / Stack 13: servico de outbox + indicador de sync

**O que foi feito**

- `packages/sync/src/status.ts`: `outboxBackoffMs` (5s dobrando ate 10min) e `formatSyncIndicator` (ONLINE — SINCRONIZADO / OFFLINE — N ALTERACOES PENDENTES / SINCRONIZANDO — x DE y / ERRO DE SINCRONIZACAO — n ITENS).
- Migracao v3 `outbox-retry`: coluna `sync_outbox.next_retry_at` + indice.
- `packages/database-local/src/outbox.ts`: `listPendingOutbox` (PENDING ou ERROR vencido, ordem de criacao, chave `device_id:event_id`), `SyncPushTransport` (interface `push(events) -> acks`), `pushLocalOutbox` (marca SYNCING, envia, ACK => SYNCED + `sync_status` da entidade; REJECTED => ERROR com backoff; falha de rede => volta PENDING com `last_error`), `getLocalSyncSummary`, `listLocalOutboxErrors`.

**Validacao**

- `npm test -- --run packages`: 39 testes. `npx tsc --noEmit` raiz OK; desktop typecheck OK.

**Status**

- Stack 13 concluida (Fase 5 outbox: tabela, servico, retry, status, logs). Commit: `feat: add outbox push service with retry backoff and sync indicator`.
- Proximo: Stack 14 - midia local (arquivo em app-data + metadata + `FileQueued`), depois Stack 15 - API cloud `POST /api/v1/sync/push`.

### 2026-08-23 - Fase 2 / Stacks 14-15: midia local + API cloud de sync + teste de aceite E2E

**O que foi feito**

- Stack 14 `media.ts`: `registerLocalMedia` (metadata + `FileQueued`), `listLocalMedia`, `listLocalMediaPendingUpload`, `markLocalMediaUploaded`. Commit `1a36a07`.
- Prisma: modelos `Device`, `SyncEvent` (sequence autoincrement = cursor, `idempotencyKey` unique, status APPLIED/REJECTED) e `Payment` (pagamento imutavel com `reversesPaymentId`). Migracao inicial `prisma/migrations/20260823000000_init` gerada por `prisma migrate diff`.
- `lib/api-auth.ts`: token Bearer JWT de dispositivo (30 dias), `authenticateDevice` valida membership ativa + dispositivo nao revogado; `organization_id` sempre do token.
- `POST /api/v1/auth/login`: credenciais + registro/upsert do dispositivo; retorna token e sessao.
- `lib/sync/apply-event.ts`: handlers zod-validados para todos os eventos emitidos localmente (Customer/Vehicle/Product/WorkOrder/Status/Checklist/Quote/QuoteApproved/StockMovement/StockReserved/FinancialAccount/PaymentReceived/Reversed/CashOpened/Movement/Closed/FileQueued); cada evento aplicado grava `AuditLog sync.<EventType>`; conflitos (status divergente, conta ja paga, caixa fechado) => REJECTED com mensagem.
- `POST /api/v1/sync/push`: um evento por transacao; `device_id:event_id` unico => reenvio devolve ACK sem reaplicar; rejeicoes ficam registradas.
- `GET /api/v1/sync/pull?cursor=`: eventos APPLIED de outros dispositivos da mesma organizacao, `next_cursor`, `has_more`.
- `outbox.ts`: ACK marca tambem entidades derivadas (OS/reservas/conta da aprovacao, conta do pagamento, etc.) como SYNCED — bug encontrado pelo E2E.
- `tests/e2e/sync.e2e.test.ts` (+ `vitest.e2e.config.mts`, `npm run test:e2e`): cenario de aceite do prompt automatizado (login online, 14 operacoes offline, reinicio, push, reenvio idempotente, verificacao Postgres/auditoria/estoque/financeiro, pull).
- Vitest unitario restrito a `packages/**` via `vitest.config.mts`.

**Validacao**

- Postgres local deste projeto: `docker compose -p caio-motos` com override de porta 5433 (5432 ocupada por outro projeto); `.env` local (gitignored) aponta para 5433. `prisma migrate deploy` + `npm run db:seed` OK.
- `npm run test:e2e` contra `next dev -p 3077`: 5/5 passaram (14 eventos ACK, reenvio 14 ACK, zero duplicacao).
- `npm test -- --run`: 40. `npx tsc --noEmit` OK. `npx next build` OK (rotas `/api/v1/*` presentes).
- Obs.: `npm run build` falha em `prisma generate` apenas enquanto o dev server segura a DLL do engine; `node_modules` e resolvido do checkout pai (worktree nao tem o proprio).

**Status**

- Stack 15 concluida (Fase 6 push/pull; Fase 10 teste de aceite automatizado). Commit: `feat: add cloud sync API (device login, idempotent push, cursor pull) and e2e acceptance test`.
- Pendente de Fase 6: `POST /api/v1/sync/files` (upload binario).
- Proximo: Stack 16 - desktop: login online via API, token em armazenamento seguro do SO, sync automatico em background, indicador permanente e tela de diagnostico.

### 2026-08-23 - Fase 2 / Stack 16: desktop conectado (login online/offline, token seguro, sync automatico, indicador, diagnostico)

**O que foi feito**

- Rust (`src-tauri/src/lib.rs`): comandos `secret_set/secret_get/secret_delete` com crate `keyring` (Windows Credential Manager); CSP com `connect-src` para a API.
- `apps/desktop/src/auth.ts`: `loginOnline` (POST `/api/v1/auth/login`, token no Credential Manager, hash PBKDF2-SHA256 210k da senha para verificacao offline — senha nunca armazenada; sessao nao sensivel em `app_settings.auth`; vincula device), `loginOffline` (exige login online previo, mesmo usuario, janela `offline_login_days` default 30, verifica hash), `getDeviceToken`.
- `apps/desktop/src/sync.ts`: transporte HTTP com Bearer, `syncNow` drena a outbox em lotes, `readSyncState` com `formatSyncIndicator`.
- `App.tsx`: tela de login (online/offline), header permanente com indicador (cor por estado), paginas Clientes e Sincronizacao (servidor, dispositivo, organizacao, pendentes/enviando/erros, ultima sync, ultimo erro, login online, expiracao do token, tabela de eventos com erro, botao Sincronizar agora); sync automatico a cada 30s e nos eventos online/offline. "Online" = servidor respondeu ao ultimo push.
- `middleware.ts` (Next): CORS apenas em `/api/v1/*` para origens do Tauri (`http://tauri.localhost` etc.) + `API_CORS_ORIGINS`.
- `tauri.conf.json`: `mainBinaryName: CaioMotos`.
- Removida a tela provisoria de "vincular organizacao" (substituida pelo login online).

**Validacao (app instalado, binario real)**

- `CaioMotos_0.1.0_x64-setup.exe /S`: exit 0; instalado em `%LOCALAPPDATA%\CaioMotos`, atalho no Menu Iniciar, registrado em Apps e Recursos.
- App dirigido via CDP do WebView2 (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`, script `drive.mjs` no scratchpad): login online OK -> cliente salvo -> "Sincronizar agora" -> indicador `ONLINE — SINCRONIZADO`; Postgres recebeu o cliente e `SyncEvent APPLIED`.
- Com a API derrubada: senha errada rejeitada offline; login offline OK; cliente offline salvo com `PENDING` (1 na outbox); `app_settings` contem apenas `auth`(nao sensivel), `device_id`, `organization_id`.
- Bug encontrado/corrigido no caminho: CORS bloqueava o WebView (origem `http://tauri.localhost`).
- Obs.: para derrubar a API usei `taskkill node.exe` (matou todos os node do usuario); dev server precisa ser reiniciado para novos testes.

**Status**

- Stack 16 concluida (Fases 2, 9 e login offline). Commit: `feat: desktop online/offline login with OS credential store, background sync, indicator and diagnostics`.
- Proximo: Stack 17 - pull aplicado localmente (cursor) + conflitos (Fase 7); Stack 18 - upload de arquivos (`/api/v1/sync/files`) + captura de fotos no desktop; Stack 19 - backup SQLite; depois portar telas restantes (motos, produtos, OS, orcamento, estoque, financeiro, caixa) para o desktop.

### 2026-08-23 - Fase 7 / Stack 17: pull aplicado localmente + conflitos explicitos

**O que foi feito**

- Migracao v4: `sync_inbox` (eventos remotos ja aplicados, idempotencia do pull) e `sync_conflicts` (evento remoto, motivo, payload remoto, estado local, status OPEN/KEEP_LOCAL/ACKNOWLEDGED).
- `apply-remote.ts`: `applyRemoteChanges` (espelho SQLite dos handlers do servidor; criacoes `INSERT OR IGNORE`; transicoes de OS/orcamento/conta verificam estado local e registram conflito em vez de sobrescrever; dispositivo remoto registrado em `devices`), `pullRemoteChanges` (cursor em `app_settings.sync_cursor` persistido so apos aplicar o lote), `listLocalSyncConflicts`, `resolveLocalSyncConflict`.
- Desktop: `syncNow` = push + pull; tela de diagnostico lista conflitos com acao "Manter local".
- Correcao: 3 arquivos tinham bytes cp1252 inseridos por edits Python sem `encoding="utf-8"`; reparados (commit `fix: restore utf-8 ...`). Regra: toda edicao via Python usa `io.open(..., encoding="utf-8")`.

**Validacao**

- `npm test -- --run`: 43 testes (replay entre dois dispositivos, idempotencia do replay, conflito de status registrado sem sobrescrever, cursor so apos lote).
- `npx tsc --noEmit` OK; desktop typecheck OK.

**Status**

- Stack 17 concluida. Commit: `feat: apply pulled remote changes locally with cursor and explicit conflicts`.
- Proximo: Stack 18 - upload de arquivos (`POST /api/v1/sync/files`) + captura de fotos no desktop (arquivo em app-data); Stack 19 - backup SQLite diario com retencao.

### 2026-08-23 - Fase 8 / Stack 18: fotos offline + upload binario

**O que foi feito**

- API: `POST /api/v1/sync/files` (multipart `mediaId` + `file`; exige Media criada pelo evento `FileQueued`; valida mime allowlist e tamanho contra a fila; grava em `public/uploads/<org>/<mediaId>.<ext>`; atualiza `Media.url`; idempotente — reupload retorna a URL existente; auditoria `sync.FileUploaded`).
- Desktop: `tauri-plugin-fs` (permissoes minimas: mkdir/write/read/exists + escopo appdata) e `files.ts`: `saveLocalFile` (arquivo em `<AppData>/files/<entidade>/<id>/<uuid>.<ext>` + `registerLocalMedia`) e `uploadPendingMedia` (so mídia criada NESTE dispositivo, so apos `FileQueued` ACK; sucesso => `markLocalMediaUploaded`; falha => `upload_status=ERROR` e re-tentativa no proximo ciclo).
- `syncNow` = push -> pull -> upload de arquivos. UI: anexo de arquivo por cliente com status do upload.
- Fix de design: `listLocalMediaPendingUpload` filtra `created_by_device_id` (midia puxada de outro device nao tem copia local).

**Validacao (app instalado)**

- CDP: login -> cliente -> anexa PNG -> arquivo real criado em `%APPDATA%/br.com.caiomotos.desktop/files/Customer/<id>/<uuid>.png` -> 2 ciclos de sync -> `UPLOADED`; Postgres `Media.url=/uploads/caio-motos-demo/<mediaId>.png`; arquivo presente em `public/uploads/`.
- `npm test -- --run`: 43; typechecks OK; `tauri build` OK.

**Status**

- Stack 18 concluida. Commit: `feat: offline photos with queued binary upload to cloud`.
- Proximo: Stack 19 - backup SQLite (diario, retencao, sem copia inconsistente) + docs de restore.

### 2026-08-23 - Stack 19: backup local do SQLite

**O que foi feito**

- `packages/database-local/src/backup.ts`: politica pura (`backupFileName`, `isBackupDoneForDay`, `selectBackupsToDelete`).
- `apps/desktop/src/backup.ts`: `runDailyBackup` no start do app — `VACUUM INTO` (snapshot consistente mesmo com o banco em uso) para `<AppConfig>/backups/backup-AAAA-MM-DD-HHMM.db`, 1x/dia, retencao 14.
- Permissoes fs adicionais minimas: read-dir, remove, escopo appconfig.

**Validacao**

- App instalado: primeiro start criou `backups/backup-2026-08-23-1659.db`; `PRAGMA integrity_check = ok`; contagem de clientes correta.
- 45 testes; typechecks e `tauri build` OK.

**Status**

- Stack 19 concluida. Commit: `feat: daily consistent sqlite backup with retention`.
- Proximo: Stack 20 - documentacao (README + docs/ do prompt: offline-first, sync, conflicts, database, security; restore documentado) e consolidacao; depois telas restantes do desktop (motos, produtos, orcamento, OS, estoque, financeiro, caixa).

### 2026-08-23 - Stacks 20-21: docs + telas P0 completas no desktop + transacao Rust

**O que foi feito**

- Docs criadas: `docs/offline-first.md` (inclui restore do backup), `docs/sync.md`, `docs/conflicts.md`, `docs/database.md`, `docs/security.md`; README com secao do desktop.
- Telas do desktop (`apps/desktop/src/pages/`): Motos, Produtos/Estoque (cadastro, entrada de compra, disponibilidade), Orcamentos (itens com produto, aprovacao presencial), OS (abrir, transicoes validas do dominio, consumo de peca, checklist de entrada, fotos, historico), Financeiro (contas, receber, estornar), Caixa (abrir, lancar, esperado, fechar). Shell com nav completa; helpers em `ui.ts` (dinheiro em centavos via `parseCents`).
- BUG REAL encontrado pelo smoke: INSERT falhando no meio do batch `BEGIN;...;COMMIT` (SKU duplicado vindo do pull) envenenava uma conexao do pool ("cannot start a transaction within a transaction").
  Correcao definitiva: comando Rust `sql_transaction` (acessa `tauri_plugin_sql::DbInstances`, `pool.begin()` em UMA conexao, bind por tipo, commit/rollback). `LocalDbExecutor` ganhou `transaction?` — desktop usa Rust; testes usam BEGIN/COMMIT do node:sqlite; fallback multi-statement mantido para executores sem pool.

**Validacao**

- Smoke UI completo no app INSTALADO via CDP (`smoke.mjs` no scratchpad): LOGIN, MOTO, PRODUTO_ESTOQUE, ORCAMENTO (aprovacao), OS (IN_PROGRESS + consumo + checklist), FINANCEIRO (PAID), CAIXA (abrir/lancar/fechar, esperado 170,00), SYNC_ALL (`ONLINE — SINCRONIZADO`, 0/0/0) — 8/8.
- `npm test -- --run`: 45; `npm run test:e2e`: 5/5; `npx tsc --noEmit` OK; `tauri build` OK.
- Smoke usa nomes/SKU unicos por run (dados anteriores persistem no servidor).

**Status**

- Commit: `feat: complete desktop P0 screens and rust-side pooled transactions`.
- Proximo: merge em `phase-2-desktop-offline-foundation` e push; consolidar checkpoint final.

### 2026-08-23 - Stack 22: edicoes offline com versionamento otimista

**O que foi feito**

- `entity-write.ts`: `updateWithOutbox` (UPDATE condicionado a `version = baseVersion`; evento com `{patch, baseVersion, resultVersion}`; erro claro em versao obsoleta sem efeitos colaterais).
- `updateLocalCustomer` / `updateLocalVehicle` / `updateLocalProduct` com allowlist de campos e validacao (inteiros para centavos/km).
- Prisma: `syncVersion Int @default(1)` em Customer/Vehicle/Product (nao pode ser `version`: Vehicle ja usa esse nome para a versao do modelo da moto). Migracao `20260823120000_entity_versions`.
- Servidor (`apply-event.ts`): handlers `CustomerUpdated`/`VehicleUpdated`/`ProductUpdated` — zod `.strict()` no patch, conflito de versao => REJECTED.
- Pull (`apply-remote.ts`): `applyRemotePatch` aplica so quando a versao local == base remota; divergencia => `sync_conflicts` (nunca last-write-wins).
- UI: edicao inline em Clientes (nome/telefone), Motos (km/cor) e Produtos (preco), enviando `baseVersion` da linha.

**Incidente de migracao (aprendizado)**

- A primeira versao da migracao usava coluna `version` e conflitou com `Vehicle.version` (texto, versao do modelo); o deploy falhou no meio e ficou marcado como failed, e o erro so apareceu no E2E como enxurrada de REJECTED "column does not exist". Correcao: `prisma migrate resolve --rolled-back` + SQL corrigido. Regra: sempre conferir a saida de `migrate deploy` (nao engolir com tail/grep).

**Validacao**

- `npm test -- --run`: 49 (update local, versao obsoleta, patch remoto ok/conflito).
- `npm run test:e2e`: 6/6 (novo teste: update sincroniza => `syncVersion 2` no Postgres; reenvio ACK idempotente; update com base obsoleta REJECTED sem sobrescrever).
- Smoke UI no app instalado: 9/9 (novo passo EDIT_OK; telefone editado chegou ao Postgres com `syncVersion 2`).

**Status**

- Stack 22 concluida. Commit: `feat: offline entity updates with optimistic versioning across local, cloud and pull`.
- Proximo: multiusuario offline / relatorios locais / assinatura+auto-update (roadmap).

### 2026-08-23 - Stack 23: relatorios locais basicos

**O que foi feito**

- `packages/database-local/src/reports.ts`: `getLocalReport(db, org, {from, to})` — OS por status no periodo, financeiro (recebido/estornado no periodo + abertos totais), caixa (sessoes/entradas/saidas), estoque abaixo do minimo (saldo derivado do ledger), clientes novos.
- `apps/desktop/src/pages/ReportsPage.tsx`: pagina "Relatorios" com filtro de periodo (inputs date nativos) e cards.

**Validacao**

- `npm test -- --run`: 50 (relatorio com dados de todos os modulos + filtro de periodo vazio).
- Smoke UI no app instalado: 10/10 (novo passo RELATORIOS_OK).

**Status**

- Stack 23 concluida. Commit: `feat: add basic local reports page`.
- P0 do prompt integralmente coberto (incluindo "relatorios locais basicos").

### 2026-08-23 - Stack 24: multiusuario offline + rate limiting

**O que foi feito**

- `apps/desktop/src/auth.ts`: credencial offline POR USUARIO — hash PBKDF2 em `offline_credential:<email>` no Credential Manager e perfil em `app_settings.auth_user:<email>`; `loginOffline` valida janela e hash do proprio usuario (nao mais so o ultimo). Token de dispositivo do sync continua sendo o do ultimo login online (documentado).
- `middleware.ts`: rate limiting em memoria por IP em `/api/v1/*` (300/min; login 10/min) com resposta 429; ponytail: mover para store compartilhado ao escalar.
- Seed auxiliar: usuario `mecanico@caiomotos.local` (MECHANIC) no Postgres local.

**Validacao**

- curl: 11a requisicao de login no minuto => 429.
- App instalado (CDP `multiuser.mjs`): admin online -> sair -> mecanico online (TWO_ONLINE_LOGINS_OK); API derrubada + app reiniciado: admin offline OK, senha errada do mecanico rejeitada, mecanico offline OK (MULTIUSER_OFFLINE_OK).
- `npm test -- --run`: 50; typechecks OK.
- Aprendizado: scripts tsx fora da arvore do projeto nao resolvem node_modules — rodar de dentro do worktree.

**Status**

- Stack 24 concluida. Commit: `feat: per-user offline login and api rate limiting`.

### 2026-08-23 - Stacks 25-26: versoes de orcamento + reabertura de OS com log

**O que foi feito**

- Stack 25 `addLocalQuoteVersion`: editar orcamento nao aprovado = NOVA versao (itens imutaveis por versao, `current_version`/total recalculados, otimista por `version`, evento `QuoteVersionCreated`); aprovacao congela a versao mais recente (itens/total/reservas da v atual); orcamento aprovado bloqueia novas versoes. Handlers no servidor (valida sucessao de versao) e no pull (conflito explicito). UI: botao "Revisar (vN+1)" pre-carrega itens da versao atual no formulario.
- Stack 26 dominio: `reopenableWorkOrderStatuses` (COMPLETED/READY/DELIVERED) + `assertWorkOrderReopen` (motivo >= 5 chars). `reopenLocalWorkOrder`: volta para IN_PROGRESS com historico `Reabertura: <motivo>`, auditoria `work_order.reopen` e evento `WorkOrderReopened` (novo no catalogo); handlers servidor/pull com verificacao de estado (conflito se divergiu). UI: campo de motivo + "Reabrir OS" no detalhe quando finalizada.

**Validacao**

- `npm test -- --run`: 56 (v2 preserva v1; aprovacao usa v2 e reserva 3.000; reabertura exige motivo e estado final; replay remoto + conflito de replay obsoleto).
- `npm run test:e2e`: 6/6. Smoke UI no app instalado: 12/12 (novos QUOTE_V2_OK e REOPEN_OK).
- Postgres conferido: `currentVersion=2, approvedVersion=2, total=105.00`, OS `IN_PROGRESS` com historico `DELIVERED -> IN_PROGRESS (Reabertura: ...)`, QuoteItem 1 por versao.

**Status**

- Stacks 25-26 concluidas. Commit: `feat: quote versions and audited work order reopen across local, cloud and pull`.
- Regras 4 e 5 do prompt ("nunca sobrescrever orcamento aprovado", "OS concluida exige log/reabertura") agora cobertas de ponta a ponta.

### 2026-08-23 - Stack 27: redesign completo do desktop + auditoria + comparativo de mercado

**Pesquisa de mercado (base do design)**

- 24 buscas/fetches sobre concorrentes 2026 (9 internacionais + 21 brasileiros). Achados que mudaram decisoes:
  - Offline-first e diferencial REAL: 8 dos 9 lideres sao nuvem pura (Tekmetric declara nao ter offline). No Brasil offline so existe em desktop legado, sem sync/multi-tenant/UI moderna.
  - Os lideres usam TEMA CLARO por padrao (oficina e ambiente iluminado); dark e pedido recorrente entregue por poucos => entregamos os DOIS com toggle.
  - Criticas dos lideres: Tekmetric "cliques demais" + curva 2-4 semanas; Shop-Ware "queria mais cor"; Mitchell 1 "layout de planilha".
  - BLOQUEADOR: nao emitimos NF-e/NFS-e; obrigatoria para Simples em 01/11/2026; todo concorrente BR emite.
  - Caso CDK Global (2024): ransomware parou ~15 mil concessionarias por 2 semanas, >US$ 1 bi de prejuizo — melhor argumento de venda do offline-first.

**Redesign (estetica "carbon/racing")**

- `apps/desktop/src/styles.css`: design system com tokens (base carbono + laranja unico), animacoes (fadeUp/pop/pulse/sweep), componentes (btn/input/card/table/badge/kpi/timeline/rail), tema claro completo em `[data-theme="light"]`, `prefers-reduced-motion`.
- Fonte Inter variavel EMBUTIDA em `src/assets/fonts/` (offline-first nao pode depender de CDN).
- `src/icons.tsx`: 24 icones SVG inline (sem dependencia).
- `src/ui.tsx`: helpers + componentes compartilhados (SyncBadge, StatusBadge, EmptyState, ErrorLine, PageHead).
- Shell novo: sidebar agrupada (Atendimento/Oficina/Gestao/Sistema), topbar com indicador de sync animado e toggle de tema, transicao de pagina.
- Todas as 8 paginas reescritas com KPIs, tabelas densas, badges semanticos, estados vazios e trilho de status da OS.

**BUG CRITICO encontrado e corrigido**

- Uma corrida no smoke expos: quando o `UPDATE ... WHERE version = ?` otimista nao casava, **o resto do lote ainda commitava** — OS, reserva, conta a receber e o evento de sync gravados com dados obsoletos, e o `QuoteApproved` errado foi ate sincronizado com o servidor. A checagem de versao era pos-commit.
- Correcao: migracao v5 cria `_tx_guard (ok INTEGER CHECK (ok = 1))` e `guardChanged()` insere 0 quando `changes() = 0` — viola o CHECK e ABORTA a transacao inteira dentro do SQLite. Aplicado em updateWithOutbox, changeLocalWorkOrderStatus, reopenLocalWorkOrder, addLocalQuoteVersion, approveLocalQuote, receive/reversePayment e closeLocalCash.
- Teste de regressao `optimistic-guard.test.ts` validado nos DOIS sentidos: 2 testes falham sem o guard, todos passam com ele.

**Auditoria de seguranca** (`docs/security/REVIEW-2026-08-23.md`)

- ALTO: `SESSION_SECRET` tem fallback hardcoded sem guarda de producao (permite forjar token de qualquer tenant).
- MEDIO: fotos em `public/uploads` servidas sem autenticacao (LGPD); `FinancialAccountCreated`/`FileQueued` sem checagem de dono cross-tenant.
- BAIXO: CSP `connect-src https:` amplo; rate limit em memoria por instancia.
- 6 CVEs high em dependencias — nenhuma alcancavel hoje (sem `next/image`, sharp nao processa upload).
- Nada foi corrigido automaticamente: aguarda decisao.

**Validacao**

- `npm test -- --run`: 59. `npm run test:e2e`: 6/6. Smoke funcional na UI NOVA (app instalado, CDP): 10/10, `NO_PAGE_ERRORS`. tsc limpo (raiz + desktop). `tauri build` OK.
- 12 screenshots das telas em dark e light no scratchpad da sessao.
- Aprendizado de teste: `innerText` reflete `text-transform: uppercase` do CSS — comparacoes de texto no smoke passaram a ser case-insensitive.

**Comparativo de mercado**: publicado como artifact (veredito por dimensao, tabelas de preco EUA/BR, lacuna offline, estetica, seguranca e recomendacao de precificacao R$ 149-199).

**Status**

- Commits: `52f2284` (redesign + guard), `4c4b1ad` (auditoria).
- Proximo: NF-e/NFS-e (bloqueador comercial), fechar achado ALTO de seguranca e tirar fotos da pasta publica.

### 2026-08-24 - Stack 28: correcoes de seguranca + venda de balcao + baixa automatica de estoque

**Decisao do usuario**: NF-e/NFS-e NAO e necessaria agora (o Caio nao trabalha assim) — fica como avanco futuro, sem prazo.

**Seguranca (achados da auditoria fechados)**

- ALTO resolvido: `loadSessionSecret()` em `lib/api-auth.ts` e `lib/session.ts` — em producao lanca no boot se `SESSION_SECRET` faltar ou tiver < 32 chars. Sem mais fallback silencioso com segredo publico do repo.
- MEDIO resolvido: uploads sairam de `public/`. Novo `lib/media-storage.ts` (dir privado, `MEDIA_DIR` ou `.data/uploads`) + rota `GET /api/v1/media/:id` que aceita cookie (web) OU bearer (desktop), valida tenant e responde `no-store`. `scripts/migrate-media-private.ts` move o acervo antigo e reescreve as URLs (rodado: 1 arquivo movido, publico agora 404).
- MEDIO resolvido: `FinancialAccountCreated` e `FileQueued` agora validam que a entidade referenciada e da organizacao do token.
- Verificado por curl: sem token 401, token invalido 401, token valido 200 image/png.

**Estoque conectado aos demais setores (pedido do usuario)**

- Diagnostico antes: reserva na aprovacao do orcamento OK; consumo na OS so por clique manual; itens PART da OS nao davam baixa; venda avulsa NAO existia (tipo `POS_SALE` no ledger sem nenhum uso).
- Migracao v6: `work_order_items.consumed_thousandths` + tabelas `part_sales` / `part_sale_items`.
- `sales.ts` `createLocalPartSale`: venda de balcao sem OS — UM lote atomico com venda + itens + BAIXA de estoque (POS_SALE negativo) + conta a receber + pagamento (ou fiado) + movimento de caixa quando ha caixa aberto e o pagamento e dinheiro + auditoria + evento `PartSaleCreated`.
- `changeLocalWorkOrderStatus`: ao ir para COMPLETED, consome automaticamente o que resta dos itens PART; bloqueia a transicao nomeando a peca se faltar saldo (ledger nunca mente sobre a prateleira).
- BUG DE DESIGN encontrado pelo teste: o consumo manual nao abatia do planejado, entao a conclusao daria baixa EM DOBRO. Corrigido com `attributeToWorkOrderItems` — distribui o consumido entre os itens do produto, e o excedente fica como material extra sem alterar o plano.
- Handlers de servidor e de pull para `PartSaleCreated`.

**Validacao**: 64 unit (5 novos), 6/6 E2E, tsc limpo. Commit `7e9aa86`.

**Proposta de UI (aguardando aprovacao — NAO aplicada)**

- `modelo de teste` publicado como artifact com 3 telas novas: **Painel** (hoje o app abre em Clientes; todo lider abre num painel), **Venda de balcao** (PDV com carrinho, formas de pagamento e aviso de baixa automatica) e **Quadro de OS** (kanban no padrao Tekmetric/AutoLeap, com a lista mantida). Mesmos tokens/tipografia/componentes do app.
- Imagens geradas com Chrome headless a partir de `.preview/proposta-telas.html` (params `?tela=` e `?tema=claro`).

## Stack 25 — portal do cliente, comprovante, painel em tempo real (2026-08-24)

Pedido do dono: telas conectadas sem quebra nem botao de enfeite, painel refletindo a operacao
em tempo real, portal do cliente por CPF + numero da OS, area privada do mecanico, comprovante
na conclusao e pesquisa de mercado/CDC.

Entregue:

- `packages/domain/src/portal.ts` — regra unica do que e publico (CPF valido, mascaras de nome/CPF/placa,
  linha do tempo). Servidor e desktop leem daqui; nao existe uma versao do "publico" por tela.
- `app/api/portal/consulta` + `app/portal` — rota publica e pagina mobile-first. O vinculo CPF ⇄ OS e a
  autenticacao: CPF errado, OS de outro cliente e OS inexistente devolvem o MESMO 404 (sem enumeracao),
  com rate limit de 10/min no middleware. Nunca sai: observacao do mecanico, custo, margem, telefone,
  endereco ou outra OS.
- `DashboardPage` — todo numero e consulta viva; alertas clicaveis levam a area correlata. Prova de tempo
  real no smoke: uma venda no balcao move "Faturado hoje" sem trocar de tela nem apertar atualizar.
- `PosPage` — venda avulsa de peca/oleo com baixa automatica de estoque, conta a receber e caixa no mesmo lote.
- `Receipt.tsx` — comprovante imprimivel: pecas, servicos, valor, moto, mecanico, dias na oficina,
  termo de garantia (art. 50 CDC), declaracao de pecas (art. 21) e selo "documento nao fiscal".
- Area privada do mecanico na OS, com aviso "o cliente nao ve" — verificado no smoke: o texto da
  observacao NAO aparece no comprovante nem na resposta do portal.

Bugs reais encontrados e corrigidos nesta stack (todos com teste):

1. `WorkOrderNotesUpdated` nao tinha handler no servidor — observacao e mecanico ficavam presos no outbox.
   Corrigido + `lib/sync/apply-event.test.ts` cruza os eventos emitidos pelo desktop com os handlers
   existentes e quebra o CI quando alguem esquecer o proximo.
2. Evento rejeitado gravava `SyncEvent` REJECTED; toda retentativa caia no atalho de idempotencia e
   repetia o erro salvo — ou seja, o deploy que corrigia o bug NUNCA destravava o dado. Agora
   `UnknownEventTypeError` (servidor mais antigo que o dispositivo) nao grava rejeicao definitiva.
3. Portal marcava "Aguardando peca" como concluido em OS que nunca esperou peca. Passo virou condicional,
   como "Pecas trocadas".
4. `createLocalWorkOrder` aceitava OS sem cliente e OS com a moto de OUTRO cliente — o que apontaria o
   portal e o historico por veiculo para a pessoa errada. Trava na camada de dados + teste.

Validacao: 76 unitarios, `tsc --noEmit` limpo na raiz e no desktop, smoke CDP no app instalado
(login -> painel -> cadastros -> PDV -> tempo real -> quadro -> observacao privada -> comprovante) sem
erro de pagina, fila de outbox drenada 14/14 e observacao do mecanico confirmada no Postgres.

Pendencia de risco LEGAL levantada pela pesquisa (identificada, NAO implementada):

- Natureza da peca (nova original / equivalente / recondicionada / usada) com autorizacao expressa
  separada. CDC art. 21 exige o uso de peca nova e original salvo autorizacao em contrario, e o art. 70
  torna CRIME empregar peca usada sem autorizacao (detencao de 3 meses a 1 ano + multa). Hoje o sistema
  nao registra essa natureza.
- Pesquisa aponta link tokenizado como padrao de mercado para portal; CPF + OS foi mantido por pedido
  do dono, com as defesas acima. O token continua como evolucao recomendada.

## Endurecimento: perda silenciosa de dados + seguranca (2026-08-24)

Ativacao do ORQUESTRADOR pedindo continuidade da sessao anterior. Leva 1 com 3 workers de LEITURA em
paralelo (auditoria arquitetural, recon da feature CDC, security-review estatico) -> sincronizacao ->
leva 2 com 3 workers de ESCRITA e posse exclusiva de arquivos (SERVIDOR, LOCAL, DESKTOP).

A auditoria inverteu a prioridade: antes da feature nova havia tres bugs de PERDA SILENCIOSA de dados.

### Bloqueadores corrigidos (perda de dado, sem alarme para o operador)

1. `outbox.ts` marcava o lote como SYNCING antes de enviar e nada devolvia a fila. App morto no meio
   do push (queda de energia na oficina) = venda, pagamento ou OS fora do servidor PARA SEMPRE, com o
   indicador preso em "SINCRONIZANDO", que o operador le como "esta trabalhando". Agora
   `recoverStuckOutbox()` roda no boot (`apps/desktop/src/App.tsx`); e seguro porque o push ja e
   idempotente por `device_id:event_id`.
2. O cursor do pull filtrava por `sequence` (autoincrement), que e alocado no INSERT mas so fica
   VISIVEL no commit, enquanto o push abre uma transacao por evento. Dois desktops sincronizando ao
   mesmo tempo = evento pulado para sempre, sem entrar em `sync_conflicts`. Era pior que o
   diagnostico: a segunda consulta avancava o cursor ate o topo global mesmo devolvendo lote vazio.
   Marca d'agua de 5s aplicada as DUAS consultas. Conserto definitivo seria `pg_current_snapshot()`.
3. A baixa automatica de estoque ao concluir a OS rodava DEPOIS do commit, em 3 transacoes soltas sem
   `guardChanged()` — a mesma classe do bug critico de 2026-08-23, remontada em outro caminho. Deixava
   OS COMPLETED com peca cobrada do cliente e nenhum movimento de estoque. Agora
   `buildWorkOrderStockConsumption` devolve statements e tudo entra num unico `runStatements`. O teste
   mata a transacao no meio e prova que NADA foi gravado.

### Coluna `consumed_thousandths` apagada (migracao local v8)

Era escrita por `db.execute` cru, sem outbox, sem guarda e sem coluna correspondente no Prisma — dado
exclusivo daquele dispositivo. A bancada B puxava a OS com o contador zerado e dava BAIXA EM DOBRO no
estoque. O valor e derivavel do ledger (`SUM(quantity_thousandths)` por OS + produto), que sincroniza
de graca. Sutileza: a atribuicao materializada era por ITEM e a derivacao so e correta por PRODUTO
(duas linhas do mesmo produto na OS nao sao distinguiveis pelo ledger), entao
`listPendingWorkOrderParts` passou a agregar por produto com `HAVING remaining > 0` — e o teto do
planejado, que o codigo antigo aplicava na mao, sai de graca do `HAVING`.

ATENCAO: `ALTER TABLE ... DROP COLUMN` exige SQLite >= 3.35. E o unico ponto irreversivel do diff em
bancos ja instalados.

### Seguranca — 14 achados verificados no codigo

As tres correcoes de 2026-08-23 (SESSION_SECRET, midia privada, cross-tenant) foram confirmadas
integras. O que ficou:

- **ALTO** — a guarda do `SESSION_SECRET` media TAMANHO e nao VALOR: o placeholder versionado no
  `.env.example` tem 55 caracteres e passava. Um `cp .env.example .env` em producao entregava forja de
  token de qualquer tenant. Guarda fatorada em `lib/session-secret.ts`, agora recusa os valores
  conhecidos do repo; `.env.example` esvaziado com o comando de geracao.
- **ALTO** — o servidor aceitava movimento de estoque sem checar saldo. A invariante existia no
  cliente local e no web, mas nao na UNICA fonte compartilhada: dois dispositivos offline consumiam a
  mesma ultima peca e o Postgres aceitava os dois sem uma linha de conflito. So movimento de SAIDA e
  barrado, senao um estoque ja negativo ficaria impossivel de corrigir por uma compra.
- **ALTO** — o servidor aceitava DOIS CAIXAS ABERTOS simultaneos. A regra existia no local e no web,
  nao no sync. Dois desktops abriam caixa na mesma manha, ambos com ACK, e o valor esperado no
  fechamento ficava errado nos dois. E dinheiro.
- **MEDIO** — `/api/v1/sync/push` nao aplicava RBAC nenhum: um MECHANIC quitava conta a receber,
  mudava preco de produto e fechava caixa. Mapa `eventType -> permission` consumindo a matriz que ja
  existia em `packages/domain/src/rbac.ts`. Excecao deliberada: `StockMovementCreated` de consumo pede
  `orders` e nao `inventory`, senao todo mecanico perderia a baixa de peca na propria OS.
- **MEDIO** — a autoria dos eventos vinha do PAYLOAD e nao do token: repudio na trilha de auditoria (o
  mecanico atribuia a baixa de estoque ou o recebimento de dinheiro ao dono). Trocado por `ctx.userId`
  nas 13 gravacoes, inclusive no audit log, que acreditava no atacante. Os schemas zod nao eram
  `.strict()`, entao remover o campo nao quebra dispositivo antigo.
- **MEDIO** — rate limit chaveado pelo PRIMEIRO elemento do `x-forwarded-for`, que e exatamente o que
  o cliente escreve: bypass trivial do limite do portal e da forca bruta de login, mais retencao
  ilimitada de buckets. Passou a usar o ultimo elemento / `x-real-ip`, com poda dos expirados.
- **MEDIO** — o login web estava FORA do matcher do middleware (e Server Action, nao rota `/api`),
  sem limite e sem lockout, com `Admin123!` versionado no seed. `/login` entrou no matcher, so o POST.
- **MEDIO** — o portal publico consultava a OS por `number` sem `organizationId`. Os numeros sao
  sequenciais e colidem entre oficinas do mesmo SaaS; um cliente das duas (mesmo CPF, normal na mesma
  cidade) receberia a OS do concorrente — reclamacao, moto, pecas e valor. Agora resolve o cliente
  pelo CPF primeiro. O contrato de 404 nao-enumeravel foi preservado.
- **BAIXO** — `assertOwned` faltante em 3 pontos e `entityType` livre no `FileQueued` (virou
  `z.enum`); guarda de producao no seed; HSTS + nosniff + Referrer-Policy; nome do mecanico mascarado
  no portal (dado pessoal de funcionario em endpoint com autenticacao fraca); credenciais de OWNER
  removidas do `defaultValue` da tela de login; PBKDF2 de 210k para 600k (OWASP) com o custo gravado
  no proprio registro para nao invalidar login offline existente; CSP do desktop deixou de aceitar
  qualquer host https; `loginOnline` recusa http que nao seja loopback.

Falsos positivos descartados de proposito e documentados: `dangerouslySetInnerHTML` do portal (injeta
constante do proprio modulo), comparacao nao-constante no hash offline (quem mede o timing ja le o
hash), `sql_transaction` aceitando SQL da webview (fronteira local do app), CORS do middleware
(allowlist sem `Allow-Credentials`). Nenhuma injecao de SQL local ou no servidor. Nenhum segredo real
no repo ou no historico do git. As 6 `high` do npm audit continuam nao alcancaveis (`next/image` nao
e usado em lugar nenhum).

### A rede de protecao ficou mais forte que o conserto

`lib/sync/apply-event.test.ts` existia justamente para pegar handler faltando, mas so cobria o lado do
SERVIDOR — o pull ficava fora da rede, e por isso `WorkOrderNotesUpdated` (corrigido na stack
anterior) ainda estava sem handler no pull. Agora cobre os DOIS lados. E a varredura por regex textual
sobre `eventType`, que era enganavel com variavel ou aspas simples, foi trocada por cruzamento contra
o vocabulario `syncEventTypes` que o TypeScript ja obriga todo emissor a usar — nao ha mais regex para
enganar. Novo `outbox-ack.test.ts` varre `sqlite_master` e falha se qualquer linha de qualquer tabela
continuar PENDING depois do ACK.

### Validacao

99 unitarios (era 76), 6/6 E2E com Postgres na 5433, `tsc --noEmit` limpo na raiz E no desktop,
`next dev -p 3077` sobe com o guard novo de segredo e o portal responde o 404 nao-enumeravel correto.
O `vitest.config.mts` passou a incluir `apps/desktop/src/**/*.test.ts`, que antes nao rodava.

### Distribuicao: assinatura e auto-update

`docs/distribuicao-assinatura-e-autoupdate.md`. Nada foi configurado de proposito — apontar o updater
para um endpoint inexistente faz o app errar a cada checagem, e a chave de update e do dono (quem gera
guarda a privada; perde-la mata o canal de update de todas as instalacoes ja distribuidas).

Dois fatos que mudam o plano:

- Desde jun/2023 a regra do CA/Browser Forum exige chave em hardware FIPS 140-2 L2 para TODO
  certificado de code signing publicamente confiavel, OV inclusive. Nao existe mais comprar OV e
  baixar `.pfx` — logo o snippet classico de CI do Tauri (importar `.pfx` de um secret base64) nao e
  o caminho em 2026.
- Certificado OV NAO zera o alerta do SmartScreen: so troca "Editor desconhecido" pelo nome da
  empresa. A reputacao acumula por volume de instalacoes e, com 3 a 10 maquinas numa oficina, pode
  NUNCA acumular. Se o objetivo e o alerta sumir, o caminho e EV ou Azure Trusted Signing.

Pendente de decisao do dono: comprar ou nao certificado (e qual), gerar o par de chaves do updater, e
escolher o canal de distribuicao (rota no Next.js que ja existe vs. GitHub Releases).

## Natureza da peça — CDC art. 21/70 (2026-08-24, commit 8350c29)

Fechado o ÚNICO item aberto com risco legal. Executado pelo ORQUESTRADOR: o coordenador escreveu o
domínio (contrato) e despachou 3 raias em paralelo com posse exclusiva (LOCAL, SERVIDOR, DESKTOP);
o coordenador costurou o typecheck integrado e fez o teste real.

### Decisões tomadas (as "melhores opções", por autorização do dono)
- Natureza é atributo do ITEM aplicado (não do produto), com default herdado do `default_nature` do
  produto no momento de adicionar. O mesmo SKU pode ser vendido novo hoje e recondicionado amanhã.
- Enum: NOVA_ORIGINAL, NOVA_EQUIVALENTE, RECONDICIONADA, USADA. Só NOVA_ORIGINAL dispensa autorização.
- Autorização é registrada na OS (`work_orders.parts_authorization`) e na venda de balcão
  (`part_sales.parts_authorization`); capturada na aprovação do orçamento e na confirmação da venda.
- A venda de balcão passou a existir no SERVIDOR: modelos `PartSale`/`PartSaleItem` criados no Prisma
  (antes `PartSaleCreated` só gravava ledger+financeiro; a peça vendida não tinha onde morar). Isso
  também fecha um buraco real da auditoria.
- Portal expõe o RÓTULO da natureza (informação do consumidor, art. 6º III) e NUNCA a autorização.

### Camadas
- Domínio: `packages/domain/src/part-nature.ts` — `assertPartNatureAuthorization(items, authorization)`
  (molde de `assertWorkOrderReopen`), `requiresPartAuthorization`, `partsRequiringAuthorization`,
  `partNatureLabels`. Ignora SERVICE/SUPPLY — natureza é só de peça de reposição.
- Local (SQLite v9): `nature` em quote_items/work_order_items/part_sale_items, `default_nature` no
  produto, `parts_authorization` na OS/venda. A regra roda ANTES do lote atômico. Handlers do pull
  propagam natureza/autorização. Ponto único de validação da OS em `buildWorkOrderCreateStatements`
  (pega criação direta E aprovação de orçamento).
- Servidor: colunas Prisma + PartSale/PartSaleItem; handlers do push gravam natureza/autorização
  preservando RBAC, assertOwned e ctx.userId. Migração `20260824110000_part_nature_and_part_sale`
  (aditiva, sem lock pesado) — aplicada no Postgres 5433.
- Desktop: `NatureSelect` e `PartNatureBadge` em `ui.tsx`; select de natureza no cadastro de produto,
  por item de peça no orçamento e no PDV; campo de autorização que aparece só quando há peça não
  original; `Receipt.tsx` com o texto legal CONDICIONAL (o texto fixo "peças novas e originais" acima
  da assinatura virava declaração falsa no dia de uma peça recondicionada).

### Teste REAL (não só unit)
- 113 unitários (era 99; +4 domínio, +7 local, +3 servidor).
- 9 E2E contra o Postgres de VERDADE (6 de aceite + 3 novos `tests/e2e/part-nature.e2e.test.ts`):
  OS com peça recondicionada + autorização chega ao Postgres (e o gate bloqueia sem autorização);
  venda de balcão de peça usada persiste no servidor com natureza + autorização; portal não vaza.
- Confirmação AO VIVO no portal real: consulta devolve os itens com rótulo "Recondicionada" em
  `items` e `partsReplaced`, e o texto da autorização NÃO aparece no corpo.
- `tsc --noEmit` limpo na raiz e no desktop; `vite build` do desktop bundla limpo (72 módulos).

### Pegadinha de ambiente que custou tempo (registrar)
O `next dev` precisa do `DATABASE_URL` INLINE no comando — o `.env` do worktree não foi suficiente
numa das subidas e o Next conectou no Postgres errado (o erp-v na 5432, senha diferente), dando
"Authentication failed" no runtime enquanto o `prisma migrate deploy` (mesma URL) conectava normal.
Subir com `DATABASE_URL=...5433... npx next dev -p 3077` resolve. O container certo é `caio-motos-db-1`
(psql direto: postgres/postgres, porta host 5433).

### O que NÃO foi feito (fronteira honesta)
Não rodei `tauri build` + click-through no app instalado via CDP. A camada de UI é mapeamento fino
sobre funções já provadas em E2E real, e ela passa em typecheck + vite build; o risco de correção
está no backend/domínio, que foi real-testado. O click-through no instalado continua disponível como
verificação de ouro se o dono quiser.

## Estamos aqui

Branch principal do trabalho: `phase-2-desktop-offline-foundation` (= `claude/caio-motos-mvp-resume-318084`), enviada ao GitHub. Sessao de 2026-08-23 encerrada com stacks 22-24 (updates offline versionados, relatorios locais, multiusuario offline + rate limiting) e validacao final ALL_GREEN (50 unit, 6 e2e, smoke UI 10/10, multiuser 2/2).

Estado consolidado (2026-08-23):

- Fase 1 (analise/plano): concluida.
- Fase 2 (desktop Tauri + SQLite + device_id): concluida — app instalavel `CaioMotos_0.1.0_x64-setup.exe` (NSIS, testado com instalacao silenciosa e app real).
- Fase 3 (dominio compartilhado): concluida (`packages/domain`).
- Fase 4 (persistencia local P0): concluida — clientes, motos, produtos, checklist, orcamentos, OS, estoque (ledger), financeiro, caixa, auditoria, midia em SQLite com migracoes versionadas.
- Fase 5 (outbox): concluida — fila transacional, retry/backoff, status, erros.
- Fase 6 (sync API): concluida — `POST /api/v1/auth/login`, `POST /api/v1/sync/push` (idempotente), `GET /api/v1/sync/pull` (cursor), `POST /api/v1/sync/files`.
- Fase 7 (conflitos): concluida — versionamento otimista + `sync_conflicts` com resolucao explicita; servidor rejeita conflito com razao.
- Fase 8 (arquivos offline): concluida — fotos em app-data + upload posterior validado de ponta a ponta.
- Fase 9 (interface de sync): concluida — indicador permanente + tela de diagnostico (pendencias, erros, conflitos, sincronizar agora).
- Fase 10 (testes): 45 unitarios + E2E de aceite (5/5, roteiro do prompt automatizado) + smoke de UI no app instalado (8/8).
- Login offline seguro: concluido (token + hash PBKDF2 no Credential Manager, janela configuravel, revogacao no proximo contato online).
- Backup local: concluido (VACUUM INTO diario, retencao 14, restore documentado).
- Telas desktop P0: Clientes, Motos, Produtos/Estoque, Orcamentos, OS (transicoes/consumo/checklist/fotos), Financeiro, Caixa, Sincronizacao.

Infra local de desenvolvimento nesta maquina:

- Postgres deste projeto: container `caio-motos-db-1` na porta 5433 (`docker compose -p caio-motos -f docker-compose.yml -f <scratchpad>/compose.override.yml`), `.env` local aponta para 5433.
- E2E: `DATABASE_URL=... E2E_BASE_URL=http://localhost:3077 npm run test:e2e` com `npx next dev -p 3077` ativo.
- Scripts de teste do app instalado (CDP/WebView2) no scratchpad da sessao: `drive.mjs`, `photo.mjs`, `smoke.mjs`.

## O que falta fazer (proximas fases)

- [x] Relatorios locais basicos e edicao inline de cliente/moto/produto no desktop.
- [x] Versoes de orcamento (revisao ate aprovar) e reabertura de OS com log/auditoria.
- [x] `CustomerUpdated`/`VehicleUpdated`/`ProductUpdated` com versionamento otimista (local + servidor + pull + UI inline).
- [x] Multiusuario no desktop (credencial offline por usuario).
- [ ] NF-e / NFS-e — DESPRIORIZADO pelo usuario em 2026-08-24 (o Caio nao emite nota); manter como avanco futuro.
- [x] Achado ALTO (SESSION_SECRET) e uploads publicos corrigidos e verificados.
- [x] As 3 telas propostas (Painel, Venda de balcao, Quadro de OS) JA ESTAO no codigo desde a
      stack do portal — o checkbox estava desatualizado.
- [x] Bloqueadores de perda silenciosa de dados (outbox preso em SYNCING, cursor do pull,
      baixa de estoque fora do lote atomico) — corrigidos em 2026-08-24 com teste nos dois sentidos.
- [x] NATUREZA DA PECA (CDC art. 21 / art. 70) — IMPLEMENTADA e testada de verdade em 2026-08-24
      (commit 8350c29). Ver a secao "Natureza da peça — CDC art. 21/70" acima. Natureza = item (default
      do produto); autorizacao na OS/venda; PartSale criado no Prisma; Receipt.tsx com texto condicional;
      portal expoe rotulo e nao a autorizacao. Falta so o click-through no app instalado via CDP.
- [ ] Assinatura do binario + auto-update: investigado e documentado em
      `docs/distribuicao-assinatura-e-autoupdate.md`; travado em decisao de compra do dono.
      Object storage na nuvem segue pendente (rate limiting feito).
- [ ] App mobile e portal do cliente (gap vs. lideres: DVI/aprovacao pelo celular).
- [ ] Emissao fiscal/WhatsApp/consulta de placa (dependentes de internet, fora do P0).
- [ ] COMISSAO AUTOMATICA POR MECANICO (roadmap p/ empresas maiores). DECISAO 2026-08-24:
      a oficina do Caio hoje tem SO ELE como mecanico + alguns assistentes, entao a comissao/mao de
      obra fica MANUAL: no Financeiro, a area "Mao de obra / comissao do mecanico" lanca uma saida
      (categoria COMISSAO) com o nome do mecanico digitado e o valor. Mantido assim de proposito
      NESTE projeto. FUTURO (empresas com varios mecanicos): cadastro de mecanicos + comissao
      calculada automaticamente por % da mao de obra da OS (ou por servico), atribuida ao mecanico
      responsavel, com relatorio de comissao por pessoa. So implementar quando houver mais de um
      mecanico a controlar.

## Riscos conhecidos

- Vulnerabilidades altas no `npm audit`; correcao automatica exige upgrades breaking.
- Build Next avisa sobre root inferido por lockfile externo em `C:\Users\VINICIUS`.
- Login offline implementado (token + hash PBKDF2 no Credential Manager); revogacao remota acontece no proximo contato online (device.revokedAt => 403).
- IDs atuais usam `cuid()`; sync offline-first deve migrar para UUID sincronizavel.
- Fotos no desktop ficam em app-data local com upload posterior (implementado); na nuvem continuam em `public/uploads` (object storage e roadmap SaaS).
- Instalador NSIS testado (instalacao silenciosa + app real); binario nao assinado (SmartScreen pode alertar) — assinatura e auto-update sao roadmap.

## Regra operacional daqui em diante

Ao concluir cada stack:

1. rodar validacoes aplicaveis;
2. atualizar esta memoria;
3. fazer commit;
4. seguir para a proxima stack.

Ao concluir cada fase:

1. atualizar status da fase nesta memoria;
2. registrar commits e validacoes;
3. registrar riscos restantes;
4. abrir a proxima fase em nova secao.
