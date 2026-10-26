# Deploy do Moto-OS — Cloud Run + Supabase em São Paulo

Stack escolhida pelo dono em 2026-10-25 (proposta: `/mnt/project-files/proposta-stack-2026-10-25.html`).
Tudo que guarda ou processa dado fica em São Paulo; os serviços têm plano grátis agora e plano pago na
mesma ferramenta depois. As contas são as mesmas do FiscWise (ver "Contas e CLIs compartilhadas" no
`CLAUDE.md`). No ar desde 2026-10-26 em https://moto-os-mmi7aeuqoa-rj.a.run.app.

| Camada | Serviço | Região |
|---|---|---|
| Servidor (Next.js: telas, portal, API de sync) | Google Cloud Run, serviço `moto-os` | `southamerica-east1` |
| Migrações | Cloud Run Job `moto-os-migrate` (mesma imagem) | `southamerica-east1` |
| Rotina diária (retenção LGPD) | Cloud Scheduler → `GET /api/cron/retencao` | `southamerica-east1` |
| Segredos | Google Secret Manager | `southamerica-east1` |
| Banco + fotos/logos | Supabase (Postgres + Storage, bucket privado) | `sa-east-1` |
| Domínio da API e do app | Cloudflare (DNS, Turnstile) + Worker repassando para o `run.app` | borda |
| Backup | GitHub Actions → `pg_dump` + `age` → Cloudflare R2 | — |
| Erros e uptime | Error Reporting e uptime check do Google Cloud | — |

Os workflows `.github/workflows/deploy-cloudrun.yml` e `db-backup.yml` ficam **inertes** até existirem as
variáveis `GCP_PROJECT_ID` e `BACKUP_AGE_RECIPIENT` no repositório.

## 1. Google Cloud (projeto próprio na conta de faturamento da Vstack)

```bash
PROJECT_ID=moto-os-prod
gcloud projects create "$PROJECT_ID" --name="Moto-OS"
gcloud billing projects link "$PROJECT_ID" --billing-account=<conta de faturamento da Vstack>
gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com cloudscheduler.googleapis.com iamcredentials.googleapis.com

gcloud artifacts repositories create moto-os --repository-format=docker --location=southamerica-east1

# Conta de serviço do servidor (só lê segredos)
gcloud iam service-accounts create moto-os-run
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:moto-os-run@$PROJECT_ID.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"

# Conta de serviço do deploy (GitHub Actions)
gcloud iam service-accounts create moto-os-deployer
for ROLE in roles/run.admin roles/artifactregistry.writer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:moto-os-deployer@$PROJECT_ID.iam.gserviceaccount.com" --role="$ROLE"
done
gcloud iam service-accounts add-iam-policy-binding moto-os-run@$PROJECT_ID.iam.gserviceaccount.com \
  --member="serviceAccount:moto-os-deployer@$PROJECT_ID.iam.gserviceaccount.com" \
  --role="roles/iam.serviceAccountUser"

# Workload Identity: o GitHub entra sem chave JSON, só deste repositório e só da branch main
# (um workflow em outra branch não vira a conta de deploy nem lê os segredos)
gcloud iam workload-identity-pools create github --location=global
gcloud iam workload-identity-pools providers create-oidc github \
  --location=global --workload-identity-pool=github \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository=='Vvs2705/moto-os' && assertion.ref=='refs/heads/main'"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
gcloud iam service-accounts add-iam-policy-binding moto-os-deployer@$PROJECT_ID.iam.gserviceaccount.com \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository/Vvs2705/moto-os"
```

Criar também um alerta de orçamento de R$ 30 só para este projeto (Faturamento → Orçamentos e alertas).

## 2. Supabase (organização da Vstack, região São Paulo)

1. Novo projeto `moto-os` em **South America (São Paulo)**. Senha do banco gerada pelo Supabase, guardada no cofre.
2. Criar um usuário próprio da aplicação (não usar o `postgres` no app) com permissão no schema `public`.
3. Storage: bucket `moto-os` **privado**.
4. Fechar a Data API para as tabelas do app: o Supabase expõe o schema `public` pela REST e as tabelas do
   Prisma não têm RLS. Tirar `public` dos schemas expostos (Settings → API) e revogar `anon`/`authenticated`:
   `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;` (idem SEQUENCES e
   `ALTER DEFAULT PRIVILEGES FOR ROLE moto_os_app IN SCHEMA public REVOKE ALL ON TABLES/SEQUENCES ...`).
   Conferir nos Security Advisors do projeto.
5. Copiar a URL do **Session pooler** (porta 5432, IPv4). O Cloud Run não tem saída IPv6, então a conexão
   direta não funciona. Ela vai em `DATABASE_URL`, `DIRECT_URL` e `BACKUP_DATABASE_URL`.

## 3. Segredos (Secret Manager, por pipe, sem aparecer na tela)

```bash
printf '%s' "$POOLER_URL" | gcloud secrets create DATABASE_URL --data-file=- --replication-policy=user-managed --locations=southamerica-east1
printf '%s' "$POOLER_URL" | gcloud secrets create DIRECT_URL   --data-file=- --replication-policy=user-managed --locations=southamerica-east1
node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64'))" | gcloud secrets create SESSION_SECRET --data-file=- --replication-policy=user-managed --locations=southamerica-east1
openssl rand -hex 32 | tr -d '\r\n' | gcloud secrets create CRON_SECRET --data-file=- --replication-policy=user-managed --locations=southamerica-east1
printf '%s' "$SUPABASE_SERVICE_ROLE" | gcloud secrets create SUPABASE_SECRET_KEY --data-file=- --replication-policy=user-managed --locations=southamerica-east1
```

Opcionais (listar em `CLOUD_RUN_EXTRA_SECRETS`): `RESEND_API_KEY`, `MERCADO_PAGO_ACCESS_TOKEN`,
`MERCADO_PAGO_WEBHOOK_SECRET`, `COUPON_HMAC_KEY` (cupom de volta; gerar uma vez com
`openssl rand -hex 32 | tr -d '\r\n' | gcloud secrets create COUPON_HMAC_KEY --data-file=- ...` e nunca trocar). No Git Bash do Windows, limpar `\r` com `tr -d '\r\n'` antes de gravar.
`SESSION_SECRET` novo derruba as sessões da stack antiga: é esperado no corte.

Liberar o acesso da conta de serviço do servidor a cada segredo já vem do papel `secretAccessor` do passo 1.

## 4. Variáveis do repositório no GitHub (Settings → Secrets and variables → Actions)

| Variável | Valor |
|---|---|
| `GCP_PROJECT_ID` | `moto-os-prod` (liga o deploy) |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github/providers/github` |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | `moto-os-deployer@moto-os-prod.iam.gserviceaccount.com` |
| `APP_URL` | origem pública do app (ex.: `https://app.<domínio>`) |
| `SUPABASE_URL` | URL do projeto Supabase |
| `SUPABASE_STORAGE_BUCKET` | `moto-os` |
| `API_CORS_ORIGINS` | origens extras, se houver |
| `TRUSTED_PROXY_HOPS` | `1` sem Worker; `2` quando o Worker da Cloudflare estiver na frente (senão todo cliente aparece com o IP da Cloudflare e os limites por IP viram um só) |
| `RESEND_FROM` | `Moto-OS <nao-responda@vstack-solutions.com.br>` |
| `CLOUD_RUN_EXTRA_SECRETS` | opcional, ex.: `RESEND_API_KEY=RESEND_API_KEY:latest` |

Criar o environment **production** (Settings → Environments), usado pelo deploy e pelo backup, com
"Deployment branches" restrito a `main`.

## 5. Primeiro deploy

Actions → **Deploy (Cloud Run)** → Run workflow: build da imagem, `prisma migrate deploy` no job, publicação
com `min-instances=0`, `max-instances=1`, 1 vCPU, 1 GiB, e teste em `/login`. Depois disso, todo merge na
`main` publica sozinho. Com 1 instância só, o rate limit em memória do `middleware.ts` vale para todos; os limites de login, cadastro e portal ficam no Postgres e continuam valendo se o máximo de instâncias subir.

## 6. Cloud Scheduler (rotina diária)

```bash
API_URL=$(gcloud run services describe moto-os --region southamerica-east1 --format 'value(status.url)')
gcloud scheduler jobs create http moto-os-retencao \
  --location=southamerica-east1 --schedule="0 7 * * *" --time-zone="Etc/UTC" \
  --uri="${API_URL}/api/cron/retencao" --http-method=GET \
  --headers="Authorization=Bearer $(gcloud secrets versions access latest --secret=CRON_SECRET)"
gcloud scheduler jobs run moto-os-retencao --location=southamerica-east1   # teste: 200 nos logs
```

São 3 jobs grátis por conta de faturamento, divididos com o FiscWise (que usa 1).

## 7. Dados

Em 2026-10-25 o dono confirmou que não há dados reais (só mockup fictício) e que o Neon sai da stack: o banco
novo começa vazio, criado pelas migrações do passo 5. Se um dia houver dados a trazer, `pg_dump` da origem e
`pg_restore --no-owner --no-privileges` **como `moto_os_app`** (assim as tabelas não ganham permissão para
`anon`), e os objetos `media/...` e `logos/...` copiados para o bucket com as mesmas chaves.

## 8. Endereço e app da oficina

O app usa a URL do Cloud Run (https://moto-os-mmi7aeuqoa-rj.a.run.app): é fixa enquanto o serviço existir, tem HTTPS do Google e não
custa nada. Ela está na CSP (`connect-src`) de `apps/desktop/src-tauri/tauri.conf.json`, em `APP_URL` e
no build do instalador (`VITE_API_BASE_URL=https://moto-os-mmi7aeuqoa-rj.a.run.app npx tauri build` e `npm run desktop:publish`, ver
`docs/desktop.md`).

Domínio próprio depois: o Cloud Run em São Paulo não mapeia domínio. Caminhos sem custo exigem a zona DNS na
Cloudflare (Worker repassando para o `run.app`); hoje o DNS de `vstack-solutions.com.br` fica no registro.br.
Ao trocar: `TRUSTED_PROXY_HOPS=2` no GitHub, CSP e `VITE_API_BASE_URL` com o domínio novo, `APP_URL`, e
novo instalador.

## 9. Backup (GitHub Actions → R2)

1. Cloudflare → R2: bucket `moto-os-backups` com ciclo de vida de 30 dias; token de API só com escrita nele.
2. `age-keygen -o moto-os-backup.key` no PC; o arquivo inteiro vai para o cofre (só ele abre os backups).
3. GitHub → Variables: `BACKUP_AGE_RECIPIENT` (a chave pública `age1...`), `R2_BUCKET`, `R2_ACCOUNT_ID`.
   Secrets: `BACKUP_DATABASE_URL` (session pooler), `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
4. Actions → **Backup do banco** → Run workflow. Depois roda todo dia às 03:00 de Brasília.

Restaurar num banco descartável, uma vez por mês:

```bash
age -d -i moto-os-backup.key moto-os-AAAAMMDDTHHMMZ.dump.age > moto-os.dump
pg_restore --no-owner --no-privileges -d "postgresql://..." moto-os.dump
```

## 10. Monitoramento

Uptime check do Cloud Monitoring em `<URL>/login`, timeout de 30 s (a primeira requisição depois de um
tempo parado acorda a instância), alerta por e-mail. Erros com stack trace aparecem no Error Reporting.

## Quando houver clientes

1. Supabase Pro (backup diário gerenciado, sem pausa).
2. `--min-instances 1` no workflow (sem partida a frio).
3. Resend Pro ao passar de 100 e-mails por dia.
