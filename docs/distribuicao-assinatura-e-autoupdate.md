# Distribuição do desktop: assinatura do binário e auto-update

Documento de investigação e plano. **Nada aqui está configurado no repositório ainda** — nenhuma chave foi gerada, nenhum certificado foi comprado, o plugin updater **não** está instalado e o `tauri.conf.json` **não** aponta para nenhum endpoint de update. Tudo o que depende de dinheiro ou de identidade jurídica está isolado na seção "Depende do dono".

## 1. Estado atual (verificado no repositório)

| Item | Valor | Onde |
|---|---|---|
| Tauri (Rust) | **2.11.5** | `apps/desktop/src-tauri/Cargo.lock` |
| Tauri CLI / API (JS) | `@tauri-apps/cli ^2.11.4`, `@tauri-apps/api ^2.11.1` | `apps/desktop/package.json` |
| Alvo de bundle | `["nsis"]`, `installMode: "currentUser"` | `apps/desktop/src-tauri/tauri.conf.json` |
| Assinatura de código | **ausente** (sem `certificateThumbprint`, sem `signCommand`) | idem |
| Artefatos de update | **ausente** (`createUpdaterArtifacts` não definido → default `false`) | idem |
| Plugin updater | **não instalado** (Cargo.toml e package.json não têm `tauri-plugin-updater`) | `Cargo.toml`, `package.json` |
| Instalador gerado hoje | `apps/desktop/src-tauri/target/release/bundle/nsis/CaioMotos_0.1.0_x64-setup.exe` | `README.md` |

Consequência prática: o instalador é **não assinado**, então o Windows SmartScreen mostra "O Windows protegeu o computador / Editor desconhecido" a cada instalação, e não existe caminho de atualização — trocar de versão hoje é baixar e reinstalar à mão.

Observação de configuração: `tauri.conf.json` é parseado com `deny_unknown_fields` (confirmado em `tauri-utils-2.9.3/src/config.rs`), ou seja **não aceita comentários nem chaves extras**. Toda decisão que precise de comentário fica documentada aqui ou no código TypeScript.

---

## 2. Assinatura de código no Windows

### 2.1 O que o Tauri 2.11 suporta (chaves reais do schema)

Verificado em `tauri-utils-2.9.3/src/config.rs`, `struct WindowsConfig`. Existem **dois modos**, mutuamente exclusivos na prática:

**Modo A — `signtool.exe` por thumbprint** (certificado precisa estar no repositório de certificados do Windows da máquina de build):

```json
{
  "bundle": {
    "windows": {
      "certificateThumbprint": "A1B1A2B2A3B3A4B4A5B5A6B6A7B7A8B8A9B9A0B0",
      "digestAlgorithm": "sha256",
      "timestampUrl": "http://timestamp.digicert.com",
      "tsp": false
    }
  }
}
```

- `certificateThumbprint`: SHA-1 do certificado, sem espaços.
- `digestAlgorithm`: sempre `sha256`.
- `timestampUrl`: **obrigatório na prática** — sem carimbo de tempo, as assinaturas param de validar quando o certificado expira. Usar a URL do próprio emissor.
- `tsp: true` só se o emissor usar RFC 3161 em vez do protocolo Authenticode legado (SSL.com usa).

**Modo B — comando de assinatura customizado** (`signCommand`), que é o caminho para HSM em nuvem / Azure:

```json
{
  "bundle": {
    "windows": {
      "signCommand": "artifact-signing-cli -e https://brazilsouth.codesigning.azure.net -a MinhaConta -c MeuPerfil -d CaioMotos %1"
    }
  }
}
```

`%1` é substituído pelo caminho do binário a assinar. Também aceita a forma objeto (`{ "cmd": "...", "args": ["...", "%1"] }`) quando algum argumento tem espaço.

Em ambos os modos o Tauri assina **o executável e o instalador NSIS**; nada mais precisa ser feito no `build.rs` ou no NSIS.

### 2.2 A restrição que muda tudo (regra CA/Browser Forum, junho/2023)

Desde 1º de junho de 2023, **todo certificado de assinatura de código publicamente confiável — OV e EV — exige que a chave privada viva em hardware certificado FIPS 140-2 nível 2 ou Common Criteria EAL4+**. Na prática:

- **Não existe mais comprar um certificado OV e baixar um `.pfx`.** O emissor entrega ou (a) um token USB físico enviado pelo correio, ou (b) acesso a um HSM/serviço de assinatura em nuvem.
- Portanto o snippet clássico da documentação do Tauri para GitHub Actions (`certutil -decode` + `Import-PfxCertificate` a partir de um secret base64) **só funciona para certificados antigos ou para "tokens virtuais" oferecidos por provedores de assinatura em nuvem**. Não é o caminho padrão em 2026. Não planejar em cima dele.
- Token físico significa: ou o build é feito na máquina onde o token está plugado (build manual, sem CI), ou é preciso um serviço de assinatura em nuvem para o CI conseguir assinar.

### 2.3 Caminhos reais em 2026

Valores em **ordem de grandeza** (anuais, USD, sem impostos de importação/IOF) — sempre reconferir o preço no momento da compra.

| Caminho | Custo (ordem de grandeza) | Prazo de emissão | Encaixe no build | Efeito no SmartScreen |
|---|---|---|---|---|
| **OV + token físico** (Sectigo, DigiCert, GlobalSign, Certum) | US$ 200–400/ano + ~US$ 50–100 do token na primeira emissão | 3 dias a ~2 semanas (validação da pessoa jurídica: contrato social/CNPJ, endereço, telefone verificável em base pública) | Só assina na máquina com o token plugado → build manual. CI fica de fora. | **Não zera o alerta.** Remove o "Editor desconhecido", mas o SmartScreen continua avisando até a reputação acumular. |
| **OV/EV via assinatura em nuvem** (SSL.com eSigner, DigiCert KeyLocker, GlobalSign HSM) | US$ 300–700/ano do certificado + ~US$ 20–60/mês do serviço de assinatura | Igual ao OV/EV correspondente | Funciona em CI: `signCommand` chamando o CLI do provedor com credenciais em secrets. | Igual ao tipo do certificado (OV ou EV). |
| **EV (Extended Validation)** | US$ 350–700/ano + token ou HSM | 1 a 4 semanas (validação mais dura: existência da empresa, verificação presencial/telefônica, às vezes exige a empresa ativa há ≥3 anos) | Igual aos acima. | Historicamente o caminho mais rápido para reputação — muitos ambientes tratam EV como confiável de cara. A Microsoft **não garante mais isso por escrito**; trate como "muito mais rápido", não "instantâneo". |
| **Azure Artifact Signing** (ex-Azure Trusted Signing / Azure Code Signing) | ~US$ 10/mês (tier Basic) + consumo mínimo de assinaturas | Dias, depois da validação de identidade da conta Azure | Melhor encaixe: `signCommand` + `artifact-signing-cli`, credenciais Azure em secrets, zero hardware. | Certificados de vida curta com carimbo de tempo; a reputação acumula na identidade do publisher, não no arquivo. Efeito comparável a OV/EV conforme o tier de identidade. |

**Ponto de atenção específico para o Brasil:** o Azure Artifact Signing é de longe o mais barato e o mais fácil de automatizar, **mas a elegibilidade por país/tipo de entidade já foi restrita** (começou limitado a entidades dos EUA/Canadá e foi expandindo). Antes de contar com esse caminho, é preciso confirmar no portal Azure se a entidade brasileira (CNPJ da VSTACK ou da oficina) é aceita e se atende ao requisito de tempo de existência. Se não for, o plano B é assinatura em nuvem da SSL.com, que aceita empresas brasileiras.

### 2.4 A verdade sobre o SmartScreen

Isso precisa estar escrito porque é a pergunta que o dono vai fazer:

- **Assinar não desliga o SmartScreen.** O SmartScreen usa *reputação*, medida por volume de downloads e instalações limpas associadas àquele publisher/arquivo. Um certificado OV recém-emitido tem reputação zero: o alerta continua aparecendo, só que agora com o nome da empresa em vez de "Editor desconhecido".
- **Reputação acumula com volume.** Um software distribuído para dezenas de milhares de máquinas limpa o alerta em dias. **Um sistema instalado em 3–10 computadores de uma oficina pode nunca acumular reputação suficiente.** Esse é o cenário aqui.
- **Consequência para este projeto:** se o objetivo é o alerta sumir de fato, EV (ou Azure Artifact Signing com identidade organizacional validada) é o caminho realista; um OV barato provavelmente gastará dinheiro e deixará o alerta lá. Um OV ainda entrega valor real (integridade e origem verificáveis do instalador, requisito para Microsoft Store e para políticas corporativas de allowlist), só não entrega a experiência "clicou e instalou sem susto".
- **Mitigação de custo zero, disponível hoje:** publicar o SHA-256 do instalador ao lado do download e documentar o caminho "Mais informações → Executar assim mesmo" no manual de instalação. Não elimina o alerta; elimina a dúvida sobre o arquivo ter sido adulterado.

### 2.5 Como o segredo entra no build sem ir para o repositório

Regra que não se negocia: **nenhuma chave, `.pfx`, senha de token ou credencial entra no Git.** Formas aceitáveis, na ordem de preferência:

1. **Azure Artifact Signing / assinatura em nuvem:** o `signCommand` no `tauri.conf.json` é público (não contém segredo — só endpoint, conta e perfil). As credenciais vão como variáveis de ambiente do runner de CI (`AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`, ou o token do eSigner), guardadas em GitHub Secrets. O repositório fica limpo por construção.
2. **Token físico:** nada no repositório. O `certificateThumbprint` é público (é só um hash do certificado, não um segredo) e pode ser commitado; a chave nunca sai do token. O build vira manual, na máquina do dono.
3. **Certificado legado em `.pfx`** (só se já existir um de antes de jun/2023): base64 em GitHub Secret, importado no runner com `certutil -decode` + `Import-PfxCertificate`, e o arquivo apagado no mesmo passo. Aceitável, mas é o caminho em extinção.

Em nenhum caso o `.gitignore` é a proteção — a proteção é o segredo nunca existir como arquivo no checkout.

---

## 3. Auto-update do Tauri

### 3.1 A distinção que causa confusão

São **duas chaves diferentes**, sem relação entre si:

| | Certificado de assinatura de código | Chave de assinatura de update |
|---|---|---|
| Para quê | O Windows confiar no instalador (SmartScreen, políticas de allowlist) | O próprio app verificar que o pacote de update veio de quem diz que veio |
| Quem emite | Uma CA pública (paga, com validação de identidade) | Você mesmo, com `tauri signer generate` (**grátis, 10 segundos**) |
| Algoritmo | Authenticode / X.509 | minisign (Ed25519) |
| Onde mora a parte pública | Dentro do binário assinado | `plugins.updater.pubkey` no `tauri.conf.json` |
| Obrigatória para o updater? | Não | **Sim** — o updater se recusa a rodar sem `pubkey` |

Ou seja: **o auto-update funciona perfeitamente sem certificado de código comprado.** As duas coisas são independentes e podem ser feitas em ordens diferentes.

### 3.2 O que o plugin exige

1. **Dependências** (ainda não instaladas):
   - Rust: `tauri-plugin-updater = "2"` e `tauri-plugin-process = "2"` (o `process` é o que permite relançar o app depois de instalar).
   - JS: `@tauri-apps/plugin-updater` e `@tauri-apps/plugin-process`.
   - Registro em `src-tauri/src/lib.rs`: `.plugin(tauri_plugin_updater::Builder::new().build())`.
2. **Permissões** em `src-tauri/capabilities/default.json`: acrescentar `"updater:default"` e `"process:allow-restart"`. Hoje a capability está corretamente enxuta e **não** tem isso.
3. **Par de chaves**: `npm run tauri signer generate -- -w %USERPROFILE%\.tauri\caiomotos.key` → gera a chave privada (protegida por senha) e a pública. A **privada nunca entra no repositório**; ela vira o secret `TAURI_SIGNING_PRIVATE_KEY` (e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) lido pelo `tauri build`.
4. **Config** no `tauri.conf.json`:

```json
{
  "bundle": {
    "createUpdaterArtifacts": true
  },
  "plugins": {
    "updater": {
      "pubkey": "<conteúdo da chave pública gerada — o conteúdo, não o caminho do arquivo>",
      "endpoints": [
        "https://app.caiomotos.com.br/api/v1/updates/{{target}}/{{arch}}/{{current_version}}"
      ],
      "windows": { "installMode": "passive" }
    }
  }
}
```

- `createUpdaterArtifacts: true` (para NSIS gera `CaioMotos_0.1.1_x64-setup.nsis.zip` + `.nsis.zip.sig` ao lado do `.exe`). O valor `"v1Compatible"` só serve para migração de apps que vieram do Tauri v1 — não é o caso.
- `pubkey` é o **conteúdo** da chave pública, não um path.
- `endpoints`: **TLS é obrigatório em produção**; o plugin só aceita `http://` se `dangerousInsecureTransportProtocol: true`, que não deve ser usado. O updater tenta o próximo endpoint da lista só quando o anterior responde fora da faixa 2XX.
- `installMode: "passive"` mostra uma barra de progresso sem pedir interação; `"quiet"` é totalmente silencioso mas falha em cenários que exigem UAC. Como o instalador é `currentUser`, a atualização não pede administrador.
- **A CSP não atrapalha:** o updater faz o download pelo lado Rust, não pela webview, então o `connect-src` restrito de `tauri.conf.json` não bloqueia a atualização. O host do endpoint precisa estar certo no config do plugin, e ponto.

### 3.3 Formato do manifesto

Dois formatos aceitos. Recomendado aqui o **dinâmico** (endpoint devolve JSON conforme a versão que perguntou):

```json
{
  "version": "0.1.1",
  "notes": "Correção da recuperação de outbox no boot.",
  "pub_date": "2026-09-01T12:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<conteúdo do arquivo .nsis.zip.sig, colado inline>",
      "url": "https://app.caiomotos.com.br/releases/CaioMotos_0.1.1_x64-setup.nsis.zip"
    }
  }
}
```

- `version` vem do `version` do `tauri.conf.json` — essa é a fonte da verdade da versão do app; `Cargo.toml` e `package.json` do desktop devem acompanhar para não divergirem.
- `signature` é o **conteúdo** do `.sig`, colado como string.
- Quando não há atualização, o endpoint responde **`204 No Content`** (não um JSON vazio, não um 404).
- O endpoint recebe `{{target}}` (`windows`), `{{arch}}` (`x86_64`) e `{{current_version}}` interpolados na URL, então dá para servir builds diferentes por versão de origem e para medir adoção sem telemetria extra.

### 3.4 Onde o endpoint mora

O servidor Next.js do projeto já existe e já serve `/api/v1/*` com CORS e rate limiting configurados — é o lugar natural. O que falta é uma rota nova:

- `app/api/v1/updates/[target]/[arch]/[currentVersion]/route.ts` — compara a versão recebida com a versão publicada e devolve o manifesto ou `204`. Precisa ser **pública** (sem token de dispositivo): um app desatualizado pode ter token expirado e ainda assim precisa atualizar.
- Os binários (`.nsis.zip`) podem ser servidos de `public/releases/` no começo e migrados para object storage quando o volume justificar. O `.zip` de um app Tauri fica na casa de poucos MB.
- Alternativa sem escrever código nenhum: usar **GitHub Releases** com um `latest.json` publicado como asset, e apontar o `endpoints` para `https://github.com/<org>/<repo>/releases/latest/download/latest.json`. Funciona hoje, é grátis, e exige que o repositório de releases seja público (ou um proxy autenticado). É a opção mais rápida para validar o mecanismo antes de construir a rota no Next.

**Esta rota não foi criada** — `app/**` está fora da raia deste worker.

### 3.5 Armadilhas conhecidas

- O Tauri **não** gera artefato de update se `createUpdaterArtifacts` ficar em `false`; o build passa, e você só descobre na hora de publicar.
- `allowDowngrades` é `true` por padrão no bundler NSIS; para impedir que um manifesto errado empurre uma versão anterior, avaliar `"allowDowngrades": false`.
- A atualização fecha o app para trocar o binário. Como o app é offline-first com outbox, é preciso garantir que não há push em voo — o mesmo problema que a recuperação de outbox no boot resolve do outro lado.
- Chave de update perdida = fim do canal de atualização para todas as instalações existentes (o `pubkey` está compilado nos binários já distribuídos). **Fazer backup da chave privada em cofre, não só na máquina do dono.**

---

## 4. Recomendação em ordem de execução

### Pode ser feito hoje, sem gastar nada e sem decisão pendente

1. **Publicar o SHA-256 do instalador** junto do download e documentar o desvio do SmartScreen no manual de instalação. Custo zero, resolve a pergunta "esse arquivo é o original?".
2. **Definir a política de versionamento**: `tauri.conf.json` é a fonte da verdade, `Cargo.toml` e `package.json` do desktop acompanham. Sem isso o manifesto de update mente.
3. **Decidir e registrar o canal de distribuição** (GitHub Releases para validar vs. rota no Next.js para produção). Só decisão, sem código.

### Depende só de trabalho técnico (barato, sem custo financeiro) — próximo passo natural

4. **Gerar o par de chaves de update** (`tauri signer generate`) — **é do dono, não de um agente**: quem gera a chave é quem guarda a privada. Depois disso, instalar o plugin, ligar `createUpdaterArtifacts`, acrescentar `updater:default` + `process:allow-restart` na capability e publicar o primeiro manifesto.
5. **Construir o endpoint de update** (rota no Next.js ou `latest.json` no GitHub Releases) **antes** de mexer no `tauri.conf.json`. Ligar o updater apontando para um endpoint inexistente faz o app errar a cada checagem.

### Trava numa decisão de compra do dono

6. **Escolher o caminho de assinatura de código.** Ordem sugerida de avaliação:
   1. Verificar elegibilidade do **Azure Artifact Signing** para a entidade brasileira. Se elegível: ~US$ 10/mês, integra por `signCommand`, sem hardware, funciona em CI. É a melhor relação custo/benefício disponível.
   2. Se não elegível: **assinatura em nuvem da SSL.com (eSigner)** com certificado **EV**, se o objetivo é o alerta sumir; com **OV**, se o objetivo é só ter origem verificável e o alerta pode continuar.
   3. **Token físico** só se o build permanecer manual na máquina do dono para sempre — é o caminho que fecha a porta da automação.

O item 6 é o único que custa dinheiro e é o único que exige documentação da pessoa jurídica. Os itens 1–5 podem andar em paralelo e entregam o auto-update funcionando mesmo com o binário ainda não assinado.

---

## 5. O que este documento deliberadamente NÃO fez

- **Não gerou chave nenhuma** e não commitou segredo nenhum.
- **Não instalou o plugin updater** nem alterou `tauri.conf.json` para apontar a um endpoint que não existe — isso faria o app errar em toda checagem de atualização.
- **Não criou a rota `/api/v1/updates/...`** no Next.js (fora da raia deste worker).
- **Não cotou preços em tempo real** — os valores são ordens de grandeza para dimensionar a decisão, não propostas comerciais.
