# Instruções do projeto — Moto-OS (`caio-motos-mvp-offline-first`)

## Regra de organização de arquivos (do dono — OBRIGATÓRIA)
- **JAMAIS criar pastas novas.** Centralizar tudo na estrutura já existente do projeto.
- Só criar uma pasta nova quando houver **necessidade real e clara** — nunca por capricho de organização.
- Documentos, notas, planos, artefatos e afins vão em pastas que **já existem** (`docs/` para
  documentação interna, `marketing/` para identidade visual/marca). Nunca inventar pasta nova para isso.
- **Nada de cópias/worktrees aninhados.** Trabalhar sempre na **pasta central do projeto** (raiz, branch
  `main`), não em worktrees dentro de `.claude/` ou `.worktrees/`.

## Estrutura (monorepo — é UM produto só, não dois projetos)
- `app/` + `lib/` + `components/` + `prisma/` + `middleware.ts` = lado **web/servidor** (Next.js): nuvem,
  portal/landing pública, sincronização.
- `apps/desktop/` = **app da oficina** (Tauri + SQLite): offline-first, o que o cliente instala.
- `packages/` = **código compartilhado** (regras de negócio: domínio, banco local, sync) entre web e desktop.
- `docs/` = documentação interna · `marketing/` = identidade visual/marca · `tests/` = e2e · `scripts/` = utilitários.
> É de propósito o offline-first compartilhar o domínio entre web e desktop. **Não reestruturar** achando que são dois projetos.

## Idioma
- **Todo texto de sistema/UI em PORTUGUÊS DO BRASIL.** Nunca deixar enum/valor cru em inglês visível ao
  usuário — usar os rótulos de `packages/domain` (`statusLabel`, `cashMovementLabel`, `paymentMethodLabel`,
  `financialCategoryLabel`, `partNatureLabels`, etc.).

## Ambiente (dev local nesta máquina)
- Postgres do projeto: container Docker `caio-motos-db-1` na porta **5433** (o cliente NÃO usa Docker;
  Docker é só dev — o cliente instala o `.exe` com SQLite embutido; o Postgres de produção fica na nuvem: hoje Neon, destino Supabase SP — ver `docs/architecture.md`).
- `next dev` precisa do `DATABASE_URL` **inline** (senão conecta no Postgres errado da 5432).
- Validar: `npx vitest --run` (unit) · `npx tsc --noEmit` (raiz e `apps/desktop`) · e2e precisa do Postgres 5433 + `next dev -p 3000`.

## Contas e CLIs compartilhadas da Vstack (levantado em 2026-10-25, sem segredos)
As contas abaixo foram criadas para o FiscWise e o dono autorizou reutilizá-las nos outros projetos.
**Nunca** gravar senha, token, chave ou connection string aqui nem no chat: segredos vão direto para o
Secret Manager / segredos do GitHub por pipe (ou ficam em `%USERPROFILE%\.<projeto>\` no PC).
- **PC do dono:** Windows 10, pasta `C:\Users\VINICIUS\Videos\MEUS PROJETOS\` (Moto-OS em
  `caio-motos-mvp-offline-first`, FiscWise em `FiscWise`). CLIs já logadas: `gcloud`, `npx supabase`,
  `npx wrangler`, `gh` (sem escopo `workflow`: para mexer em `.github/workflows` pelo gh, o dono roda
  `gh auth refresh -s workflow`), Docker, Node 24. Faltam `age`, `psql`, `pg_dump`.
- **Google Cloud:** login `vinicius@vstack-solutions.com.br`; uma conta de faturamento para todos os
  projetos; projeto do FiscWise `fiscwise-prod-da9a` (Cloud Run, Scheduler, Secret Manager, Artifact
  Registry e Workload Identity em `southamerica-east1`). Cada produto tem projeto GCP próprio na mesma
  conta de faturamento (Moto-OS: `moto-os-prod`, a criar). A cota grátis do Cloud Run e os 3 jobs grátis do
  Scheduler são **por conta de faturamento**, divididos entre os produtos.
- **Supabase:** organização "Vvs2705's Org" (login pelo GitHub Vvs2705). Free = 2 projetos **ativos** por
  organização; hoje o `fiscwise` ocupa um (sa-east-1). Projetos novos sempre em São Paulo (sa-east-1).
- **Cloudflare:** conta pessoal `vsouz009@gmail.com` (não é o e-mail da Vstack); domínios fiscwise.com.br e
  contabilidadeflow.com.br; R2 com os backups do FiscWise.
- **GitHub:** `Vvs2705`. Deploy por Workload Identity (sem chave JSON) e backup diário criptografado com
  `age`; modelo pronto em `Vvs2705/FiscWise` (`DEPLOY.md`, `.github/workflows/`).
- Guia do Moto-OS na nova stack: `docs/DEPLOY.md`.
