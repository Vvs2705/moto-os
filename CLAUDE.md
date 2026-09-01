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
  Docker é só dev — o cliente instala o `.exe` com SQLite embutido; o Postgres de produção fica na nuvem/Fly.io).
- `next dev` precisa do `DATABASE_URL` **inline** (senão conecta no Postgres errado da 5432).
- Validar: `npx vitest --run` (unit) · `npx tsc --noEmit` (raiz e `apps/desktop`) · e2e precisa do Postgres 5433 + `next dev -p 3000`.
