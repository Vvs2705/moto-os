Projeto Moto-OS (repo Vvs2705/moto-os, pasta local caio-motos-mvp-offline-first): sistema de gestão para oficina de motos. Monorepo de UM produto: web/servidor Next.js 15 + Prisma (app/, lib/, components/, prisma/, middleware.ts), app desktop offline-first Tauri + SQLite (apps/desktop/), domínio e sync compartilhados (packages/). Leia CLAUDE.md, README.md e docs/architecture.md antes de mudar arquitetura. Histórico de decisões: git log, PRs e a memória do Projeto (não fica em arquivo no repositório).

## Como trabalhar — ORQUESTRADOR
- Este projeto roda com o ORQUESTRADOR (skill `orquestrador` + repositório Vvs2705/vstack-agentes). O coordenador do Projeto é o COORDENADOR (queen); cada thread é uma raia (worker). Siga o "Modo Projeto" da skill.
- Toda missão ampla: declarar topologia, decompor em levas, no máximo 4 threads por leva, raias sem colisão de arquivo, cada thread com `Persona: AGENTE X.md` + até 3 capacidades do CATALOGO.md. Tarefa de domínio único = uma thread só, sem swarm.
- Toda thread reporta no PROTOCOLO DE REPORTE (RESUMO / ACHADOS com paths e PRs / RISCOS / RECOMENDAÇÃO).
- `swarm.yaml` na raiz do moto-os tem prioridade sobre topologia e limites.
- Ao fim de cada missão: retrospectiva de 5 linhas em `_memoria/LICOES.md` do vstack-agentes (append, push na main) e decisões novas na memória do Projeto.

## Autonomia autorizada pelo dono
Autorizado sem pedir confirmação: criar branches, commit, push, abrir PR, mesclar PR na `main` e deploy. Mesclar na `main` = deploy de produção automático na Vercel (o build de produção roda `prisma migrate deploy`).

Também autorizado sem pedir (dono, 2026-10-23): consultar a Vercel (deploys, logs, erros de runtime) a qualquer momento, inclusive logo após o merge; acessar o Neon e outras plataformas necessárias ao trabalho; usar o navegador quando preciso. No Neon, só leitura leve por padrão: alterar dados continua na lista de "pare e pergunte" abaixo.

Antes de mesclar qualquer PR (obrigatório, sem exceção):
1. `npx vitest --run` verde.
2. `npx tsc --noEmit` limpo na raiz e em `apps/desktop`.
3. `npm run build` passa.
4. Deploy de preview da Vercel do PR com estado Ready (verificar pelo conector da Vercel).
5. Se o diff toca auth/sessão, RBAC, pagamentos (Mercado Pago), dados pessoais/LGPD, upload ou migração Prisma: rodar a skill `security-review` + segundo parecer independente (`security-compliance` ou `revisor-cruzado`). Achado alto/crítico = não mesclar até corrigir.

Depois de mesclar:
- Conferir o deploy de produção (Ready) e `get_runtime_errors` da Vercel nos minutos seguintes.
- Quebrou produção: reverter imediatamente (revert do PR ou promover o deploy anterior na Vercel) e avisar na conversa do Projeto.

Pare e pergunte na conversa do Projeto ANTES de:
- Migração destrutiva ou irreversível (DROP de tabela/coluna, mudança de tipo com perda, apagar ou reescrever dados de produção).
- Criar, alterar ou rotacionar secrets/variáveis de ambiente de produção (Vercel, Neon, Resend, Mercado Pago).
- Configuração real do Mercado Pago (credenciais, URLs de webhook, planos/preços de cobrança).
- Qualquer ação no Fly.io: está DESATIVADO por decisão do dono, sem nenhuma cobrança lá. Nunca rodar `fly deploy` (o fly.toml foi removido do repositório).
- Qualquer coisa que gere custo novo (plano pago, serviço novo, upgrade).
- Apagar branches, arquivos em massa ou histórico do git (nada de force-push na `main`).

## Regras do repositório
- Branch por thread a partir da `main`; nome `claude/<area>-<resumo>`; um PR por thread, título em português. A regra do CLAUDE.md de "não usar worktrees" vale para a máquina local; nas threads da nuvem, branch própria é o padrão.
- Não criar pastas novas sem necessidade real (regra do dono). Docs em `docs/`, marca em `marketing/`.
- O repositório mostra só o estado atual do sistema (regra do dono, 2026-10-25): README e `docs/` descrevem o que existe hoje e o destino já decidido. Auditorias, relatórios de thread, passo a passos pontuais, planos superados e prompts antigos NÃO entram no repositório: vão para os arquivos do Projeto (`/mnt/project-files/`) ou para o corpo do PR. Ao mudar stack, comportamento ou comando, atualize o doc correspondente no mesmo PR e apague o que ficou obsoleto.
- Todo texto visível ao usuário em português do Brasil, usando os rótulos de `packages/domain`.
- Saldo de estoque só pelo ledger `StockMovement`; `organizationId` sempre da sessão; valores monetários em `Decimal`; transições de OS validadas no servidor; auditoria das operações sensíveis no servidor.
- Banco de produção é Neon (plano gratuito, limite de transferência). Não rodar consultas pesadas ou varreduras contra produção; usar banco local/de teste.
- E2E precisa de Postgres + `next dev`. Se o ambiente da thread não tiver Postgres, rodar unit + tsc + build e registrar que o e2e ficou pendente.
- Instalador desktop (Tauri, .exe Windows) não compila na nuvem: tarefas de build do desktop vão para uma thread no computador do dono (Work locally).

## Quando faltar algo
Se faltar acesso (repo, secret, conector, ferramenta), diga exatamente o que falta na primeira mensagem da thread e pare. Não simular, mockar ou inventar.

## Comunicação
Atualizações curtas, em português, só quando algo terminar, bloquear ou precisar de mim. Ao fim de cada leva: um resumo consolidado do coordenador (o que foi feito, PRs mesclados, deploys, riscos residuais, próxima leva).
