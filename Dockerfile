# Servidor Moto-OS (Next.js + Prisma/Postgres). Imagem para o Google Cloud Run (ver docs/DEPLOY.md).
# A mesma imagem roda o serviço e o job de migração (`npx prisma migrate deploy`).
# Não inclui apps/desktop (é o cliente), só o tauri.conf.json de onde o login lê a versão do instalador.
FROM node:24-slim AS base
WORKDIR /app
# openssl é exigido pelo engine do Prisma em runtime.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Valores SÓ de build: o `next build` avalia o SESSION_SECRET ao carregar as páginas (modo produção),
# e o `prisma generate` precisa do formato da URL. Em runtime, o Cloud Run injeta os segredos REAIS
# do Secret Manager por cima.
ENV SESSION_SECRET="build-time-only-nao-usado-em-runtime-0123456789"
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build?schema=public"
# gera o client do Prisma e compila o Next (o build já roda `prisma generate && next build`)
RUN npm run build

FROM base AS run
ENV NODE_ENV=production
# node_modules vem do stage de build porque contém o client do Prisma já gerado + a CLI do Prisma
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/next.config.ts ./next.config.ts
ENV NEXT_TELEMETRY_DISABLED=1
# O Cloud Run informa a porta em PORT (8080); local/docker usa 3000.
EXPOSE 8080
# Fotos e logos vão para o Supabase Storage (lib/object-storage.ts): o disco do container é efêmero.
CMD ["sh", "-c", "exec npx next start -p ${PORT:-3000} -H 0.0.0.0"]
