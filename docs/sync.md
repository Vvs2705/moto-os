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

## Arquivos

Foto/arquivo: salvo em `<AppData>/files/<entidade>/<id>/<uuid>.<ext>` → metadata em `media` + evento `FileQueued` → após o ACK do evento, upload binário `POST /api/v1/sync/files` (multipart, valida mime/tamanho contra a fila, idempotente) → `Media.url` atualizado e `upload_status=UPLOADED`. Só o dispositivo que criou o arquivo faz o upload.

## Ordem de um ciclo (`syncNow`)

1. push (drena a outbox em lotes);
2. pull (aplica mudanças dos outros dispositivos);
3. upload de arquivos pendentes.

Automático a cada 30s, ao voltar a conexão, e manual pelo botão.
