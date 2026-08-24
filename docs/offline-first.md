# Offline-first

A oficina não pode parar se a internet cair. Toda ação do usuário no desktop:

```text
AÇÃO → SALVA NO SQLITE LOCAL (concluída) → ENTRA NA OUTBOX → COM INTERNET → SINCRONIZA
```

O banco local (`%APPDATA%/br.com.caiomotos.desktop/oficina.db`) é a fonte persistente real, não cache.

## O que funciona 100% offline

Clientes, motos, produtos, checklist, orçamentos (criação e aprovação presencial), OS (criação e máquina de estados), estoque (ledger imutável, reservas, consumo), financeiro (contas, pagamentos, estornos), caixa (abrir/movimentar/fechar), auditoria, fotos locais.

## Login offline

- O primeiro login no dispositivo exige internet (`POST /api/v1/auth/login`).
- O token de dispositivo (30 dias) e o hash PBKDF2-SHA256 (210k iterações) da senha ficam no Windows Credential Manager — a senha nunca é armazenada.
- Depois, o login offline é permitido pela janela configurável `app_settings.offline_login_days` (padrão 30 dias desde o último login online daquele usuário). Multiusuário: cada usuário que já logou online neste computador tem sua própria credencial offline (hash por e-mail no Credential Manager); o token de dispositivo usado no sync é o do último login online.
- Revogação: `Device.revokedAt` no servidor bloqueia o dispositivo no próximo contato online (401/403).

## Indicador permanente

Header do app: `ONLINE — SINCRONIZADO`, `OFFLINE — N ALTERAÇÕES PENDENTES`, `SINCRONIZANDO — x DE y`, `ERRO DE SINCRONIZAÇÃO — n ITENS`. "Online" significa que o servidor respondeu ao último push, não apenas que há rede. A tela "Sincronização" traz o diagnóstico completo (pendências, erros, conflitos, última sync, botão Sincronizar agora).

## Backup local

No start do app, 1x/dia: `VACUUM INTO` (cópia consistente mesmo com o banco em uso) para `backups/backup-AAAA-MM-DD-HHMM.db`, retenção de 14 arquivos.

**Restore:** feche o app, renomeie `oficina.db` (guarde), copie o backup desejado para `oficina.db`, abra o app. As migrações pendentes são reaplicadas automaticamente; eventos ainda não sincronizados no backup voltam para a outbox e serão reenviados (o servidor deduplica por `device_id:event_id`).
