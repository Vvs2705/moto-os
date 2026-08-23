# IMPORTANTE — CONTINUAÇÃO DO DESENVOLVIMENTO

Antes de alterar o projeto, leia:

`CHATGPT_OFFLINE_FIRST_PROMPT.md`

Esse arquivo contém a nova arquitetura oficial: aplicativo desktop instalável, offline-first, SQLite local e sincronização automática com a nuvem.

---

# Caio Motos — MVP

MVP funcional do sistema de gestão para oficina de motos, baseado no PRD fornecido.

## O que está implementado

- Multi-tenant por `organizationId`
- Login com sessão HTTP-only e senha com bcrypt
- RBAC básico por perfil
- Dashboard operacional
- Clientes e motos
- Gestão de usuários e configuração da empresa
- Produtos + estoque por ledger (entrada/ajuste/consumo)
- Orçamentos com itens, versão e aprovação
- Criação automática de OS ao aprovar orçamento
- Reserva de peças no orçamento aprovado
- OS com máquina de estados
- Fotos da OS por categoria (storage local no piloto)
- Checklist de entrada
- Financeiro básico: contas a receber/pagar
- Caixa: abertura, movimentos e fechamento
- Auditoria das operações sensíveis
- Relatórios básicos
- Link manual de WhatsApp
- Páginas imprimíveis para orçamento/OS
- Seed de demonstração

## Requisitos

- Node.js 20+
- Docker (recomendado para PostgreSQL)

## Rodar localmente

```bash
cp .env.example .env
docker compose up -d
npm install
npm run db:migrate -- --name init
npm run db:seed
npm run dev
```

Acesse http://localhost:3000

### Usuário inicial

- E-mail: `admin@caiomotos.local`
- Senha: `Admin123!`

Troque a senha antes de qualquer uso real.

## Decisões importantes

1. **Saldo de estoque não é editado diretamente.** O saldo é calculado pelo ledger `StockMovement`.
2. **Tenant não vem do formulário.** O `organizationId` é obtido da sessão no servidor.
3. **Orçamento aprovado é versionado.** A versão aprovada é preservada.
4. **Transições da OS são validadas no servidor.**
5. **Auditoria é escrita no servidor** para operações críticas.
6. **Valores monetários usam `Decimal` no Prisma/PostgreSQL.**

## Escopo fora desta primeira entrega

Integração fiscal real, WhatsApp API oficial, anexos em object storage, compras/XML, PDV completo, agenda, comissões, garantias e portal do cliente estão preparados como próximos módulos do roadmap, mas não entram neste MVP P0 executável.

## Produção

Antes de publicar comercialmente: configurar HTTPS, banco gerenciado com backups/restores testados, observabilidade, rate limiting, MFA, storage privado e política LGPD.

## Desktop offline-first (Tauri)

- Dev: `cd apps/desktop && npm install && npm run tauri dev` (exige Rust + VS Build Tools C++ + WebView2).
- Instalador Windows: `npm run tauri build` gera `apps/desktop/src-tauri/target/release/bundle/nsis/CaioMotos_0.1.0_x64-setup.exe` (defina `VITE_API_BASE_URL` para o servidor padrão do login).
- Dados locais: `%APPDATA%/br.com.caiomotos.desktop/` (`oficina.db`, `files/`, `backups/`). Restore: ver `docs/offline-first.md`.
- Testes: `npm test` (unitários dos pacotes) e `npm run test:e2e` (aceite offline->sync; requer Postgres migrado/semeado e `next dev` ativo).
- Docs: `docs/offline-first.md`, `docs/sync.md`, `docs/conflicts.md`, `docs/database.md`, `docs/security.md`.
