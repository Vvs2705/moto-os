# Plano de migracao offline-first

## Estado atual

O MVP atual e uma aplicacao Next.js full-stack com React, TypeScript strict, Prisma e PostgreSQL. A UI fica em `app/`, os componentes compartilhados em `components/`, as regras utilitarias em `lib/`, e o modelo relacional em `prisma/schema.prisma`.

As mutacoes de negocio estao concentradas em `app/actions.ts` como Server Actions. Elas validam sessao, permissao, tenant e executam transacoes Prisma diretamente contra PostgreSQL. Isso entrega o MVP web atual, mas prende regras importantes ao runtime online do Next.js.

## Stack atual identificada

- Next.js 15 com App Router.
- React 19.
- TypeScript strict.
- Prisma 6.
- PostgreSQL via Docker Compose.
- Autenticacao por cookie HTTP-only com JWT assinado via `jose`.
- Senhas com `bcryptjs`.
- Validacao parcial com `zod`.
- Upload local de fotos em `public/uploads`.

## Modulos funcionais

- Login online e sessao HTTP-only.
- Multi-tenant por `organizationId` obtido da sessao.
- RBAC basico por papel.
- Dashboard operacional.
- Clientes.
- Motos.
- Produtos.
- Estoque por ledger de `StockMovement`.
- Orcamentos com itens, versao atual e aprovacao.
- Criacao automatica de OS ao aprovar orcamento.
- Reserva de pecas em orcamento aprovado.
- OS com maquina de estados em `lib/workflow.ts`.
- Checklist de entrada.
- Consumo de pecas por movimento negativo de estoque.
- Financeiro basico.
- Caixa com abertura, movimentos e fechamento.
- Auditoria para operacoes sensiveis.
- Relatorios basicos.
- Fotos de OS em armazenamento local do servidor.
- Seed de demonstracao.

## Dependencias online ou web-first

- Persistencia depende de PostgreSQL acessivel.
- Autenticacao offline ainda nao existe.
- Server Actions exigem o servidor Next.js ativo.
- Regras de dominio estao acopladas ao Prisma e ao request/session server-side.
- IDs usam `cuid()` do Prisma, nao UUID sincronizavel.
- Upload salva arquivo no diretorio publico da aplicacao web, nao em app-data local do dispositivo.
- Nao existem `device_id`, outbox, cursor de pull, status de sync ou diagnostico de sincronizacao.
- Nao existem endpoints `sync/push`, `sync/pull` e `sync/files`.
- Nao ha schema SQLite local nem migracoes locais versionadas.
- Nao ha instalador desktop Windows.

## Regras de dominio reutilizaveis

- Matriz de permissao em `lib/session.ts`.
- Maquina de estados de OS em `lib/workflow.ts`.
- Regra de estoque por ledger em `lib/stock.ts` e nas mutacoes `addStock`/`consumePart`.
- Aprovacao de orcamento preservando `approvedVersion`.
- Criacao de OS a partir do orcamento aprovado.
- Reserva e liberacao de pecas.
- Auditoria como registro separado de operacoes sensiveis.
- Caixa fechado por `closedAt` e movimento apenas com caixa aberto.
- Tenant isolation por `organizationId` consultado no backend.

## Mudancas obrigatorias para offline-first

1. Extrair regras de dominio para pacote compartilhado sem dependencia de Next.js, cookies ou Prisma Client.
2. Criar persistencia local SQLite para entidades P0 com UUID, `organization_id`, `version`, `sync_status`, `synced_at`, `device_id`, `created_by_device_id` e `deleted_at` quando aplicavel.
3. Criar identidade persistente de dispositivo.
4. Criar outbox local persistente para eventos sincronizaveis.
5. Converter operacoes P0 para salvar primeiro no banco local e registrar evento na outbox na mesma transacao.
6. Adicionar Tauri para empacotar o app desktop Windows.
7. Criar tela/indicador permanente de conectividade e sincronizacao.
8. Projetar login offline apos primeiro login online usando armazenamento seguro do SO.
9. Criar API cloud incremental para push, pull e arquivos.
10. Implementar idempotencia por `device_id + event_id`.
11. Implementar conflitos com versionamento otimista e resolucao explicita para entidades criticas.
12. Trocar fotos de OS para app-data local com upload posterior.
13. Criar backups locais SQLite e documentar restore.
14. Adicionar testes de persistencia offline, reinicio, sync, idempotencia, conflito, estoque, financeiro, caixa e auditoria.

## Estrategia de migracao

### Marco 1: base versionada e valida

- Inicializar Git no projeto.
- Criar commit base com o estado atual.
- Criar repositorio GitHub privado para historico.
- Instalar dependencias e validar typecheck/build.
- Corrigir quebras bloqueantes sem alterar escopo funcional.

### Marco 2: monorepo incremental

Evoluir sem reescrita destrutiva:

```text
apps/web-current
apps/desktop
apps/cloud-api
packages/domain
packages/database-local
packages/database-cloud
packages/sync
packages/auth
packages/shared
```

O app Next atual pode ser mantido inicialmente como fonte de UI e referencia operacional. A extracao deve ocorrer por regras, tipos e servicos, nao por copia cega.

### Marco 3: dominio compartilhado

Extrair primeiro:

- RBAC.
- transicoes de OS.
- tipos de eventos de estoque.
- calculo de disponibilidade de estoque.
- invariantes de orcamento aprovado.
- invariantes de caixa/financeiro.
- formatos de auditoria.

Cada regra extraida deve ter teste unitario antes de ser usada pelo desktop.

### Marco 4: SQLite local e outbox

Criar schema local com:

- `devices`.
- `sync_outbox`.
- `sync_cursors`.
- entidades P0: clientes, motos, produtos, orcamentos, itens, OS, historico de OS, checklist, estoque, reservas, financeiro, caixa, auditoria e media.

Toda escrita local P0 deve acontecer em transacao unica:

```text
alteracao da entidade
registro de auditoria local quando aplicavel
registro de evento na outbox
```

### Marco 5: desktop Tauri

- Configurar Tauri para Windows.
- Definir app data: banco, backups, arquivos e logs.
- Adicionar comandos IPC validados para operacoes locais.
- Manter permissao minima do Tauri.
- Gerar instalador `CaioMotos-Setup.exe` apenas depois dos testes P0.

**Scaffold realizado (2026-08-23):**

- Local: `apps/desktop` (Vite + React + TypeScript strict; `src-tauri` com Tauri 2 + `tauri-plugin-sql` sqlite).
- Instalar/rodar: `cd apps/desktop && npm install && npm run tauri dev`.
- Instalador: `npm run tauri build` gera NSIS em `apps/desktop/src-tauri/target/release/bundle/nsis/`.
- Banco local: `sqlite:oficina.db` no app config dir do Tauri (Windows: `%APPDATA%/br.com.caiomotos.desktop/oficina.db`).
- Schema e `device_id` persistente vem de `packages/database-local` (`initializeLocalDatabase`, `ensureDeviceId`); regras de negocio vem de `packages/domain` por import relativo, sem duplicacao.
- `device_id` fica em `app_settings` antes do vinculo ao tenant; a linha em `devices` (com `organization_id`) e criada no primeiro login online.
- Capability `default.json`: apenas `core:default` + `sql:default` + `sql:allow-execute`; CSP restrita.

### Marco 6: sincronizacao cloud

- Criar API TypeScript separada ou modulo dedicado para sync.
- Implementar `POST /api/v1/sync/push`.
- Implementar `GET /api/v1/sync/pull?cursor=...`.
- Implementar `POST /api/v1/sync/files`.
- Garantir idempotencia, tenant isolation e auditoria server-side.
- Confirmar que estoque, caixa e financeiro sincronizam eventos imutaveis, nunca saldo final.

## Sequencia de implementacao P0

1. Clientes.
2. Motos.
3. Produtos.
4. Checklist.
5. Orcamentos.
6. Ordens de servico.
7. Estoque.
8. Financeiro.
9. Caixa.
10. Auditoria.
11. Fotos locais.
12. Sync diagnostics.

## Criterios de aceite do MVP offline

- Primeiro login online cria material local seguro para uso offline.
- App abre sem internet apos reinicio do computador.
- Criacao de cliente, moto, checklist, orcamento, OS, consumo, recebimento, caixa e foto persiste localmente sem internet.
- Outbox mantem eventos pendentes apos fechar e abrir o app.
- Ao reconectar, push nao duplica eventos reenviados.
- Pull aplica alteracoes incrementais apenas depois de persistir tudo com sucesso.
- Estoque continua sendo soma de movimentos.
- Pagamento confirmado nao e apagado, apenas estornado.
- Caixa fechado nao recebe movimento silencioso.
- Auditoria sensivel nao pode ser alterada por usuario comum.
- Toda entidade de negocio respeita `organization_id`.

## Riscos e decisoes pendentes

- Escolha da biblioteca de SQLite/Tauri precisa considerar migracoes, Decimal monetario e empacotamento Windows.
- O login offline exige armazenamento seguro do sistema operacional; nao deve ser resolvido com localStorage.
- IDs atuais `cuid()` precisarao de estrategia de migracao para UUID sem perder dados.
- O app atual usa Server Components e Server Actions; a UI desktop precisara de camada client/local ou bridge IPC.
- A API cloud pode reutilizar partes do Next atual, mas sync e idempotencia tendem a ficar mais claros em modulo/API separado.
- Deploy comercial deve aguardar validacao de seguranca, backup, restore e LGPD.
