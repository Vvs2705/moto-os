# App da oficina (desktop)

Tauri 2 + React + SQLite em `apps/desktop/`. Instalador NSIS por usuário (não pede administrador), com o
SQLite e as fontes embutidos. Comportamento offline e sincronização: [offline-first.md](offline-first.md)
e [sync.md](sync.md).

## Desenvolvimento

```bash
cd apps/desktop
npm install
npm run tauri dev
```

Exige Rust, Visual Studio Build Tools (C++) e WebView2. O build do instalador só roda no Windows; não
compila nas threads da nuvem.

## Gerar e publicar um instalador

A URL do servidor é gravada no build (`VITE_API_BASE_URL`, lida em `apps/desktop/src/local-db.ts`).
Sem ela o app aponta para `localhost:3000`. A CSP em `apps/desktop/src-tauri/tauri.conf.json` só libera
`https://moto-os-mmi7aeuqoa-rj.a.run.app` em produção (Cloud Run): ao mudar de servidor, troque o `connect-src` **e** a variável.

```bash
cd apps/desktop
VITE_API_BASE_URL=https://moto-os-mmi7aeuqoa-rj.a.run.app npx tauri build
cd ../..
npm run desktop:publish
git add public/Moto-OS-setup.exe public/Moto-OS-setup.exe.sha256
```

`desktop:publish` copia o `.exe` gerado em `apps/desktop/src-tauri/target/release/bundle/nsis/` para
`public/Moto-OS-setup.exe` e grava o SHA-256 em `public/Moto-OS-setup.exe.sha256`. A página de login mostra
o botão "Baixar instalador · versão X", com a versão lida do `tauri.conf.json`. Para conferir o arquivo
baixado no Windows: `certutil -hashfile Moto-OS-setup.exe SHA256`.

O primeiro login de cada computador precisa de internet. A conta real de uma oficina é criada com
`scripts/seed-oficina.ts` (instruções no próprio arquivo); `prisma/seed.ts` é só para dev.

## Dados no computador da oficina

- Pasta: `%APPDATA%\br.com.motoos.desktop\` com `oficina.db` (SQLite em WAL), `files/` e `backups/`.
- Token do dispositivo e hash da senha para login offline ficam no Gerenciador de Credenciais do Windows,
  nunca no SQLite.
- Backup automático uma vez por dia e restauração: ver [offline-first.md](offline-first.md#backup-local).

## Limitações conhecidas (decisões do dono)

- Binário **sem assinatura de código**: o SmartScreen mostra "Editor desconhecido" na primeira execução.
- **Sem atualização automática**: versão nova é baixada e instalada por cima pela página de login.
- SQLite local sem criptografia.
