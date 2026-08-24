# Segurança

- TypeScript strict em todo o repo; validação de entrada com zod nas rotas `/api/v1/*`.
- Multi-tenant: `organization_id` sempre derivado do token autenticado, nunca do corpo da requisição; nenhuma sincronização mistura tenants.
- Token de dispositivo: JWT HS256 (SESSION_SECRET), 30 dias, exige membership ativa e dispositivo não revogado a cada chamada; `Device.revokedAt` corta o acesso.
- Desktop: segredos (token, hash de senha offline) no Windows Credential Manager via crate `keyring` — nunca em SQLite/localStorage; senha nunca armazenada (PBKDF2-SHA256 600k (OWASP) para verificação offline; credenciais gravadas antes da elevação carregam o custo antigo no próprio registro e são rederivadas no próximo login online).
- Tauri com menor privilégio: capability única da janela principal com `core:default`, `sql` e `fs` restrito aos diretórios do app; CSP restritiva (connect-src limitado); sem acesso a shell.
- CORS: apenas origens do app desktop (`http://tauri.localhost` etc. + `API_CORS_ORIGINS`), somente em `/api/v1/*`.
- Idempotência em toda operação crítica (`device_id:event_id`); pagamentos/estoque/caixa imutáveis com compensação; auditoria gravada na mesma transação da ação (local) e por evento aplicado (nuvem).
- Uploads: allowlist de mime, limite de tamanho, tamanho conferido contra a fila.
- Rate limiting em `/api/v1/*`: 300 req/min por IP (10/min no login), em memória por instância (mover para store compartilhado ao escalar horizontalmente).
- Roadmap: assinatura de binário do instalador, object storage na nuvem.
