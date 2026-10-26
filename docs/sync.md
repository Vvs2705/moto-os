# Sincronização

## Outbox (local)

Cada escrita local grava a(s) linha(s) da entidade **e** o evento na `sync_outbox` no MESMO `execute` multi-statement (`BEGIN; ...; COMMIT;`) — o pool do `tauri-plugin-sql` não garante conexão entre chamadas, então a transação nunca é dividida em múltiplas chamadas.

Estados: `PENDING → SYNCING → SYNCED` ou `ERROR` (com `last_error`, `attempts`, `next_retry_at` = backoff exponencial 5s→10min). `SYNCED` só após ACK do servidor. Falha de transporte devolve o lote para `PENDING`.

## Push

`POST /api/v1/sync/push` (Bearer token de dispositivo, até 200 eventos):

- idempotência por `device_id:event_id` (`SyncEvent.idempotencyKey` único): reenvio devolve ACK sem reaplicar;
- cada evento é aplicado em uma transação própria (handler zod-validado em `lib/sync/apply-event.ts`) + `AuditLog sync.<EventType>`;
- payload inválido/conflito ⇒ `REJECTED` com mensagem (fica registrado em `SyncEvent` com status REJECTED).

## Pull

`GET /api/v1/sync/pull?cursor=<sequence>` retorna `changes[]` (eventos APPLIED de OUTROS dispositivos da organização), `next_cursor` e `has_more`. O desktop aplica tudo (`packages/database-local/src/apply-remote.ts`, espelho dos handlers do servidor), grava cada evento em `sync_inbox` (idempotência do pull) e só então persiste `app_settings.sync_cursor`.

## Carga inicial (PC novo)

Um PC que nunca puxou nada chama `GET /api/v1/sync/snapshot` antes do primeiro pull e recebe o estado atual da oficina (contrato de tabelas e colunas em `packages/sync/src/snapshot.ts`, montado por `lib/sync/snapshot.ts` com o mesmo RBAC do pull). Cursor, eventos já cobertos e linhas saem da mesma foto do banco (transação REPEATABLE READ).

- Com `Accept: application/x-ndjson` a carga vem em lotes de até mil linhas (uma linha JSON por lote: `start`, `rows`..., `end`), lida do banco em keyset e transmitida conforme sai, sem tamanho máximo. O desktop grava cada lote numa transação e só marca a carga como feita quando chega o `end` com o total certo; carga cortada no meio é refeita no próximo ciclo com uma foto nova, que substitui as linhas da tentativa anterior (nunca as criadas no próprio PC).
- Sem esse cabeçalho (app antigo) a resposta é um JSON único.
- Fotos e arquivos não entram na carga.

## Ids dos itens-filho

Itens de orçamento, de OS e de venda não levam id no evento: todos os lados derivam o mesmo id do pai (`packages/sync/src/ids.ts`, UUID v5 de `<id do pai>/<versão:posição>`, `<posição>` ou, no item de OS vindo da aprovação, o id do item de orçamento). PC de origem, servidor e os outros PCs gravam o mesmo id, e a carga inicial não duplica itens.

## Arquivos

Foto/arquivo: salvo em `<AppData>/files/<entidade>/<id>/<uuid>.<ext>` → metadata em `media` + evento `FileQueued` → após o ACK do evento, upload binário `POST /api/v1/sync/files` (multipart, valida mime/tamanho contra a fila, idempotente) → `Media.url` atualizado e `upload_status=UPLOADED`. Só o dispositivo que criou o arquivo faz o upload.

## Ordem de um ciclo (`syncNow`)

1. push (drena a outbox em lotes);
2. pull (aplica mudanças dos outros dispositivos);
3. upload de arquivos pendentes.

Automático a cada 30s, ao voltar a conexão, e manual pelo botão.
