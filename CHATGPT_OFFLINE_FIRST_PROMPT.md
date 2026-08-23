# CHATGPT_OFFLINE_FIRST_PROMPT.md

## Missão

Leia todo este repositório antes de alterar qualquer arquivo.

Este projeto é o MVP do sistema **Caio Motos**, originalmente construído como aplicação web/SaaS. A nova direção oficial é transformar o sistema em um **aplicativo desktop instalável, híbrido e offline-first**, sem perder a preparação para SaaS e sincronização em nuvem.

A oficina não pode parar se a internet cair.

## Regra arquitetural principal

O sistema deve funcionar assim:

```text
AÇÃO DO USUÁRIO
    ↓
SALVA IMEDIATAMENTE NO BANCO LOCAL
    ↓
AÇÃO É CONSIDERADA CONCLUÍDA
    ↓
ENTRA NA FILA DE SINCRONIZAÇÃO
    ↓
QUANDO HOUVER INTERNET
    ↓
SINCRONIZA COM A NUVEM
```

O banco local NÃO é cache. É uma base persistente real.

Se o computador for desligado enquanto estiver sem internet, ao abrir novamente os dados precisam continuar disponíveis.

## Arquitetura alvo

### Desktop
- Tauri
- React
- TypeScript strict
- Tailwind
- SQLite local
- armazenamento local de fotos/arquivos

### Nuvem
- API TypeScript
- PostgreSQL
- autenticação central
- multi-tenant
- object storage
- endpoints de sincronização

### Sincronização
- UUID
- Outbox Pattern
- cursor incremental
- idempotência
- retry automático
- versionamento
- detecção de conflitos
- resolução explícita de conflitos
- sincronização de arquivos
- eventos imutáveis para estoque, caixa e financeiro

## Objetivo do produto

> Caio Motos será um sistema desktop híbrido, local-first e preparado para SaaS. As operações essenciais da oficina funcionam integralmente sem internet. Os dados são persistidos imediatamente no banco local e sincronizados automaticamente com o servidor central quando houver conectividade. A indisponibilidade da internet nunca deve impedir a operação normal da oficina.

Considere essa definição uma restrição arquitetural obrigatória.

## O que deve funcionar offline

Prioridade P0:

- login offline após autenticação online inicial;
- clientes;
- motos;
- checklist;
- diagnósticos;
- orçamentos;
- versões de orçamento;
- aprovação presencial/manual;
- ordens de serviço;
- timeline da OS;
- produtos;
- estoque;
- reservas;
- consumo de peças;
- financeiro básico;
- contas;
- pagamentos;
- caixa;
- auditoria;
- fotos locais;
- relatórios locais básicos.

## O que pode depender de internet

Somente funções realmente externas:

- sincronização com servidor central;
- backup remoto;
- emissão fiscal online;
- WhatsApp API;
- e-mail;
- consulta externa de placa;
- pagamentos integrados;
- serviços de terceiros.

## Estratégia de migração

Antes de codificar:

1. Leia o repositório inteiro.
2. Leia o README.
3. Inspecione banco/schema.
4. Inspecione autenticação e RBAC.
5. Inspecione clientes e motos.
6. Inspecione orçamento e versionamento.
7. Inspecione OS e máquina de estados.
8. Inspecione estoque.
9. Inspecione financeiro.
10. Inspecione caixa.
11. Inspecione auditoria.
12. Identifique dependências diretas do PostgreSQL/Next.js.
13. Identifique regras de domínio reutilizáveis.
14. Crie `/docs/offline-first-migration-plan.md`.
15. Só depois comece a migração.

Não reescreva tudo do zero.

Reutilize componentes, tipos, validações, regras e UI existentes sempre que fizer sentido.

## Estrutura recomendada

Evoluir gradualmente para algo próximo de:

```text
/apps
  /desktop
    /src
    /src-tauri

  /cloud-api
    /src

/packages
  /domain
  /database-local
  /database-cloud
  /sync
  /auth
  /validation
  /ui
  /shared
  /providers

/docs
  architecture.md
  offline-first.md
  sync.md
  conflicts.md
  database.md
  security.md
```

Não force essa estrutura se causar uma refatoração destrutiva. Adapte à base atual.

## Banco local

Usar SQLite no aplicativo desktop.

Entidades essenciais devem existir localmente.

Toda entidade de negócio deve continuar respeitando:

```text
organization_id
```

Usar UUIDs para IDs sincronizáveis.

Avaliar campos:

```text
id
organization_id
created_at
updated_at
version
sync_status
synced_at
device_id
created_by_device_id
deleted_at
```

## Dispositivo

Criar uma identidade persistente para cada instalação:

```text
devices

id
organization_id
name
platform
app_version
last_seen_at
revoked_at
created_at
```

Cada instalação recebe um `device_id`.

## Outbox

Criar tabela local semelhante a:

```text
sync_outbox

id
organization_id
device_id
event_type
entity_type
entity_id
operation
payload
created_at
attempts
last_error
synced_at
status
```

Eventos possíveis:

```text
CustomerCreated
CustomerUpdated
VehicleCreated
VehicleUpdated
ChecklistCompleted
QuoteCreated
QuoteVersionCreated
QuoteApproved
QuoteRejected
WorkOrderCreated
WorkOrderStatusChanged
StockReserved
StockMovementCreated
PaymentReceived
PaymentReversed
CashOpened
CashMovementCreated
CashClosed
AuditEventCreated
FileQueued
```

Requisitos:

- persistência após reinício;
- retry automático;
- backoff;
- idempotência;
- registro de erro;
- marcar SYNCED somente após confirmação do servidor.

## Push e Pull

Implementar sincronização incremental.

### Push

Desktop envia eventos pendentes.

Exemplo:

```text
POST /api/v1/sync/push
```

### Pull

Desktop busca alterações após cursor.

Exemplo:

```text
GET /api/v1/sync/pull?cursor=...
```

Servidor retorna:

```text
changes[]
next_cursor
```

Persistir `next_cursor` somente depois de aplicar todas as alterações corretamente.

## Idempotência

Toda operação crítica deve possuir chave idempotente.

Sugestão:

```text
device_id + event_id
```

Se o mesmo evento for reenviado, o servidor NÃO pode duplicar:

- pagamento;
- movimentação de estoque;
- reserva;
- aprovação;
- lançamento financeiro;
- movimento de caixa.

## Conflitos

Não aplicar `last write wins` cegamente.

### Entidades simples
Exemplos:
- telefone;
- endereço;
- observações.

Usar versionamento otimista e, quando necessário, merge ou escolha explícita.

### Entidades críticas
Nunca sobrescrever silenciosamente:
- estoque;
- pagamentos;
- caixa;
- auditoria;
- aprovação;
- fiscal;
- histórico de OS.

Preferir eventos imutáveis e operações compensatórias.

## Estoque

Regra obrigatória:

> Nunca editar saldo diretamente.

O saldo deve continuar sendo consequência do ledger.

Sincronizar eventos como:

```text
+10 PURCHASE
-1 WORK_ORDER_CONSUMPTION
-1 POS_SALE
+1 RETURN
```

Nunca sincronizar somente:

```text
stock = 8
```

Cada movimento deve ter UUID único.

Correção de estoque deve gerar movimento compensatório.

## Caixa e financeiro

Mesma filosofia do estoque.

Não sincronizar apenas saldo final.

Sincronizar eventos:

```text
PaymentReceived
PaymentReversed
CashOpened
CashMovementCreated
CashClosed
CashCorrectionCreated
```

Pagamento confirmado:
- não pode ser apagado;
- correção via estorno;
- deve gerar auditoria.

## Orçamentos

Manter:
- versionamento;
- aprovação registrada;
- orçamento aprovado imutável;
- aprovação item a item quando suportada.

Offline:
- criação;
- edição enquanto não aprovado;
- aprovação presencial/manual;
- registro de pendência quando depender de link remoto.

## Ordem de Serviço

A OS deve funcionar completamente offline.

Manter máquina de estados.

Exemplo:

```text
RECEBIDA
DIAGNOSTICO
ORCAMENTO
AGUARDANDO_APROVACAO
APROVADA
AGUARDANDO_PECA
EM_SERVICO
CONTROLE_QUALIDADE
PRONTA
ENTREGUE
```

Transições inválidas precisam ser bloqueadas no domínio, não só na UI.

## Fotos e arquivos

Fluxo:

```text
captura/seleção
    ↓
salva arquivo local
    ↓
grava metadata no SQLite
    ↓
entra na fila de upload
    ↓
quando online
    ↓
upload
    ↓
confirmação
    ↓
SYNCED
```

Guardar:
- caminho local;
- URL remota;
- categoria;
- usuário;
- entidade;
- data;
- visível ao cliente;
- status de upload.

## Indicador de conectividade

Mostrar permanentemente no app:

```text
ONLINE — SINCRONIZADO
```

ou

```text
OFFLINE — 17 ALTERAÇÕES PENDENTES
```

ou

```text
SINCRONIZANDO — 8 DE 17
```

ou

```text
ERRO DE SINCRONIZAÇÃO — 2 ITENS
```

Criar também uma tela administrativa de diagnóstico de sincronização.

## Login offline

Projetar login offline seguro:

- primeiro login no dispositivo exige internet;
- depois permitir uso offline por período configurável;
- nunca armazenar senha em texto;
- guardar tokens/session material usando armazenamento seguro do SO;
- registrar último login online válido;
- permitir revogação quando voltar online.

## Multi-tenant

Preservar integralmente.

Toda entidade deve respeitar `organization_id`.

Nenhuma sincronização pode misturar tenants.

Nunca confiar em `organization_id` arbitrário enviado pela UI.

## Backup local

Criar estratégia de backup SQLite.

Sugestão:

```text
/app-data
  /database
    oficina.db

  /backups
    backup-YYYY-MM-DD-HHMM.db

  /files
```

Requisitos:
- backup diário;
- retenção configurável;
- restore documentado;
- evitar cópia inconsistente durante escrita.

## Segurança

Manter:
- TypeScript strict;
- RBAC;
- validação de entrada;
- tenant isolation;
- auditoria;
- HTTPS na nuvem;
- secrets fora do repo;
- logs sem tokens/senhas;
- rate limiting;
- idempotência.

No Tauri:
- menor privilégio;
- permissões restritas;
- IPC validado;
- evitar acesso desnecessário a shell;
- tokens em armazenamento seguro do sistema operacional.

## Regras que não podem ser quebradas

1. Nunca editar saldo de estoque diretamente.
2. Nunca apagar pagamento confirmado sem estorno.
3. Nunca alterar documento fiscal emitido silenciosamente.
4. Nunca sobrescrever orçamento aprovado.
5. OS concluída exige log/reabertura para mudança relevante.
6. Caixa fechado não pode ser editado silenciosamente.
7. Auditoria sensível não pode ser alterada por usuário comum.
8. Regra crítica não pode existir somente no frontend.
9. Toda entidade de negócio deve respeitar `organization_id`.
10. Toda sincronização crítica precisa ser idempotente.

## Sequência obrigatória

### Fase 1 — análise
- mapear a arquitetura atual;
- listar o que já funciona;
- listar dependências online;
- identificar módulos reaproveitáveis;
- criar `/docs/offline-first-migration-plan.md`.

### Fase 2 — desktop
- adicionar Tauri;
- manter React/TypeScript;
- configurar SQLite;
- criar diretório de dados;
- criar `device_id`.

### Fase 3 — domínio compartilhado
Extrair regras:
- orçamento;
- OS;
- estoque;
- financeiro;
- caixa;
- RBAC;
- validações.

### Fase 4 — persistência local
Migrar nesta ordem:
1. clientes;
2. motos;
3. produtos;
4. checklist;
5. orçamento;
6. OS;
7. estoque;
8. financeiro;
9. caixa;
10. auditoria.

### Fase 5 — outbox
- tabela;
- serviço;
- retry;
- status;
- logs.

### Fase 6 — sync API
Implementar:
```text
POST /api/v1/sync/push
GET  /api/v1/sync/pull
POST /api/v1/sync/files
```

### Fase 7 — conflitos
Implementar versionamento por entidade.

### Fase 8 — arquivos offline
Fotos locais + upload posterior.

### Fase 9 — interface de sincronização
Mostrar:
- online/offline;
- pendências;
- última sincronização;
- erros;
- botão sincronizar agora.

### Fase 10 — testes
Criar testes de offline, sincronização, conflito e idempotência.

## Teste de aceite obrigatório

O sistema deve passar por este cenário:

1. Iniciar online.
2. Fazer login.
3. Desconectar internet.
4. Fechar o aplicativo.
5. Abrir novamente.
6. Entrar offline.
7. Criar cliente.
8. Criar moto.
9. Criar checklist.
10. Criar orçamento.
11. Criar OS.
12. Alterar status.
13. Consumir peça.
14. Registrar recebimento.
15. Registrar movimento de caixa.
16. Adicionar foto.
17. Fechar o aplicativo.
18. Abrir ainda offline.
19. Confirmar persistência.
20. Reconectar internet.
21. Sincronizar.
22. Confirmar PostgreSQL.
23. Confirmar ausência de duplicação.
24. Confirmar auditoria.
25. Confirmar estoque correto.
26. Confirmar financeiro correto.

## Instalador Windows

O objetivo final é gerar:

```text
CaioMotos-Setup.exe
```

Prioridade inicial: Windows.

Preparar:
- nome;
- ícone;
- versão;
- diretório de dados;
- logs;
- estratégia futura de atualização;
- assinatura de binário como roadmap.

## Padrões de código

- TypeScript strict.
- Não usar `any` sem justificativa.
- Não deixar placeholders.
- Não deixar TODO abandonado.
- Não usar mock em produção.
- Funções pequenas.
- Nomes claros.
- Migrações versionadas.
- Testes automatizados.
- Logs estruturados.
- Tratamento explícito de erro.
- Não engolir exceptions silenciosamente.

## Forma de trabalho do assistente

Antes de alteração relevante:

1. identifique os arquivos envolvidos;
2. explique brevemente o motivo;
3. faça a alteração;
4. rode testes/lint/typecheck/build aplicáveis;
5. corrija os erros encontrados;
6. atualize documentação;
7. avance para a próxima etapa.

Não peça confirmação a cada arquivo.

Pode avançar autonomamente seguindo este plano.

## Primeira ação ao abrir este arquivo

Faça exatamente nesta ordem:

1. inspecione todo o repositório;
2. identifique a stack atual;
3. mapeie a arquitetura;
4. liste o que já está funcional;
5. liste o que precisa mudar para offline-first;
6. crie `/docs/offline-first-migration-plan.md`;
7. só então comece a Fase 2.

Não comece apagando ou reescrevendo o projeto.
