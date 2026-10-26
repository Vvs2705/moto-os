# Segurança

- TypeScript strict em todo o repo; validação de entrada com zod nas rotas `/api/v1/*`.
- Multi-tenant: `organization_id` sempre derivado do token autenticado, nunca do corpo da requisição; nenhuma sincronização mistura tenants.
- Token de dispositivo: JWT HS256 (SESSION_SECRET), 30 dias, exige membership ativa e dispositivo não revogado a cada chamada; `Device.revokedAt` corta o acesso.
- Desktop: segredos (token, hash de senha offline) no Windows Credential Manager via crate `keyring` — nunca em SQLite/localStorage; senha nunca armazenada (PBKDF2-SHA256 600k (OWASP) para verificação offline; credenciais gravadas antes da elevação carregam o custo antigo no próprio registro e são rederivadas no próximo login online).
- Tauri com menor privilégio: capability única da janela principal com `core:default`, `sql` e `fs` restrito aos diretórios do app; CSP restritiva (connect-src limitado); sem acesso a shell.
- CORS: apenas origens do app desktop (`http://tauri.localhost` etc. + `API_CORS_ORIGINS`), somente em `/api/v1/*`.
- Idempotência em toda operação crítica (`device_id:event_id`); pagamentos/estoque/caixa imutáveis com compensação; auditoria gravada na mesma transação da ação (local) e por evento aplicado (nuvem).
- Uploads: allowlist de mime, limite de tamanho, tamanho conferido contra a fila.
- Rate limiting: 300 req/min por IP em `/api/v1/*` e 10/min no login e no portal, em memória por instância (`middleware.ts`), mais limites compartilhados na tabela `RateLimit` (`lib/rate-limit-db.ts`): login por IP (30 tentativas em 15 min somando todas as contas), bloqueio do login por conta + IP após falhas seguidas, cadastro por IP (5 por hora) e consulta do portal por IP e por CPF. Esses valem com várias instâncias.
- Recuperação de senha (`/login/recuperar` → `/login/redefinir`): resposta igual para e-mail com ou sem conta, envio depois da resposta (`after`) para o tempo não denunciar a conta; token de 256 bits, 1 hora, uso único, só o sha256 no banco (`User.passwordResetTokenHash`); limite de 5 pedidos/h por IP e 3/h por e-mail na tabela `RateLimit`; a troca zera o bloqueio de login, confirma o e-mail e incrementa `sessionVersion` (todas as sessões web e PCs saem); o 2FA continua exigido. A página do link não envia Referer.
- Fotos das OS são privadas: nunca ficam em `public/`, saem só por `GET /api/v1/media/:id` com sessão + tenant; armazenamento privado na nuvem (`lib/media-storage.ts`).
- Pendente por decisão do dono: assinatura do binário do instalador e criptografia do SQLite local.
