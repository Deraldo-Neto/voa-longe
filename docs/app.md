# App Android: configuração e compilação

> Complemento do `docs/projeto.md`. Aqui ficam os passos que só se fazem uma vez, como o APK é compilado e o que cada tela faz. A base técnica é a mesma do Provas Inteligentes (`Deraldo-Neto/provas-inteligentes`, `docs/app.md`).

- **Última atualização:** 24/11/2026

---

## 1. Visão geral

- **Projeto:** `app/VoaLonge/`, .NET MAUI 10, só Android (`net10.0-android`, ARM de 64 bits, Android 7 ou mais novo, porque o Firebase Auth 24 exige a API 24).
- **Pacote (ApplicationId):** `com.deraldoneto.voalonge`. Precisa ser igual no `.csproj`, no app Android cadastrado no Firebase e no `google-services.json`.
- **Firebase:** projeto próprio, separado do Provas Inteligentes: **Voa Longe**, id `voa-bd19a` ([console](https://console.firebase.google.com/project/voa-bd19a/overview)).
  - `Plugin.Firebase.Auth` 5.0.1 inicializa o Firebase e guarda o login.
  - **Login Google** pelo **Credential Manager** do Android (`Platforms/Android/LoginGoogle.cs`), entregue ao Firebase Auth. Igual ao Provas.
  - **Firestore pelo SDK nativo** (`Platforms/Android/ViagemDados.cs`): os documentos entram e saem como JSON, no formato do `docs/firestore.md`. Sem banco local: o cache offline do Firestore guarda o que foi lido e enfileira o que foi gravado sem internet, mesmo com o app fechado.
- **Telas em HTML** (`HybridWebView`, arquivos em `Resources/Raw/wwwroot/`). O JavaScript chama os métodos da classe `Ponte` (`Paginas/PainelPagina.cs`). As páginas vão dentro do APK, com fontes do sistema, então funcionam offline.
- **Compilação:** GitHub Actions (`.github/workflows/android.yml`), igual ao Provas. No ambiente do Claude não dá para compilar, porque o download do Android SDK é bloqueado.

---

## 2. Configuração única

Nenhuma senha ou chave passa pelo chat nem pelo repositório.

### 2.1 Criar o projeto no Firebase

No [console do Firebase](https://console.firebase.google.com), com a mesma conta Google do Provas:

1. **Adicionar projeto.** Sem Google Analytics. ✅ Criado em 07/12/2026: nome **Voa Longe**, id `voa-bd19a`.
2. **Plano Spark** (gratuito, sem cartão). Uma pessoa fica muito longe dos limites (50 mil leituras e 20 mil gravações por dia).
3. **Firestore Database** → **Criar banco de dados** → edição **Standard**, local `southamerica-east1` (São Paulo) → **modo de produção**.
4. **Authentication** → **Vamos começar** → **Login com o Google** → ativar, com o seu e-mail de suporte → Salvar.
5. **Regras do Firestore:** Firestore → **Regras** ([link](https://console.firebase.google.com/project/voa-bd19a/firestore/rules)) → cole o `firestore.rules` deste repositório → **Publicar**. As regras liberam só a sua conta Google.

### 2.2 Keystore (assinatura do APK)

**Recomendado: usar a mesma keystore do Provas Inteligentes.** Assinar dois apps com a mesma chave é normal, e evita guardar mais um par de arquivos. É preciso ter guardado o `provas.keystore` e o `senha.txt` da configuração do Provas (seção 2.1 do `docs/app.md` dele):

- No Cloud Shell (ícone **>_** no console do Google Cloud), envie os dois arquivos (**⋮** → **Fazer upload**) e rode:

  ```bash
  keytool -list -v -keystore provas.keystore -alias provas -storepass "$(cat senha.txt)" | grep -E "SHA1|SHA256"
  base64 -w0 provas.keystore > provas.b64
  cloudshell edit provas.b64 senha.txt
  ```

- **Anote o SHA-1 e o SHA-256:** vão para o Firebase no passo 2.3.

**Sem os arquivos do Provas,** crie uma keystore nova (os secrets do GitHub não deixam ler o que foi guardado):

```bash
SENHA=$(openssl rand -base64 32 | tr -d '/+=' | cut -c1-24)
keytool -genkeypair -keystore voalonge.keystore -alias voalonge -keyalg RSA -keysize 4096 \
  -validity 10000 -storepass "$SENHA" -keypass "$SENHA" -dname "CN=Deraldo Neto, C=BR"
keytool -list -v -keystore voalonge.keystore -alias voalonge -storepass "$SENHA" | grep -E "SHA1|SHA256"
base64 -w0 voalonge.keystore > voalonge.b64
echo "$SENHA" > senha.txt
cloudshell download voalonge.keystore
cloudshell download senha.txt
cloudshell edit voalonge.b64 senha.txt
```

Nesse caso, o alias é `voalonge`: no GitHub, crie também a **variável** `ANDROID_KEYSTORE_ALIAS` = `voalonge` (passo 2.4). Guarde o `voalonge.keystore` e o `senha.txt` num lugar seguro e particular: sem eles, uma versão nova só instala desinstalando a anterior.

### 2.3 Cadastrar o app Android no Firebase

No projeto `voa-bd19a`:

1. **Configurações do projeto** (engrenagem; [link](https://console.firebase.google.com/project/voa-bd19a/settings/general)) → **Seus apps** → **Adicionar app** → **Android**.
2. **Nome do pacote:** `com.deraldoneto.voalonge`. **Apelido:** Voa Longe. **SHA-1:** o do passo 2.2.
3. Depois de criado, no mesmo app, **Adicionar impressão digital** e cole também o **SHA-256**.
4. **Baixe o `google-services.json`.** Baixe só depois de cadastrar o SHA-1, com o login Google já ativado (passo 2.1), para o arquivo trazer o cliente OAuth do tipo web, que o login usa.
5. Coloque o arquivo em `app/VoaLonge/google-services.json`: no GitHub, abra a pasta `app/VoaLonge`, **Add file** → **Upload files** (ou mande o arquivo para o Claude). Ele não é segredo: vai dentro de todo APK, e quem protege os dados são as regras do Firestore.

### 2.4 Secrets do GitHub

No repositório `voa-longe`: **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:

| Nome | Valor |
| :- | :- |
| `ANDROID_KEYSTORE_BASE64` | conteúdo do `.b64` (uma linha só) |
| `ANDROID_KEYSTORE_PASSWORD` | conteúdo do `senha.txt` |

Só com a keystore nova: na aba **Variables**, **New repository variable** `ANDROID_KEYSTORE_ALIAS` = `voalonge`. Com a do Provas, não precisa: o padrão é `provas`.

Depois, no Cloud Shell: `rm -f *.keystore *.b64 senha.txt`.

---

## 3. Compilar e instalar

- **PR:** o workflow só compila. Sem o `google-services.json` real, ele usa `app/ci/google-services.exemplo.json` e avisa que o APK não funciona.
- **Push na `main`** (ou o botão **Run workflow** na aba Actions): compila, assina e publica o APK numa **Release** (`v0.1.<número da execução>`). Só publica se a keystore e o `google-services.json` real existirem.
- **Instalar:** no aparelho, abra a Release mais nova no GitHub (aba **Releases**), baixe o `.apk` e abra. As versões seguintes instalam por cima, sem perder nada.
- **Versão:** a tela de login e a tela inicial mostram a versão instalada (`0.1.<n>`).

---

## 4. O que o app faz

1. **Login** com a conta Google (a única que as regras liberam).
2. **Início** (`inicio.html`, `inicio.js`): as viagens, a que está acontecendo primeiro, depois as próximas (com os dias que faltam) e as que já passaram. Embaixo:
   - **Criar viagem:** nome, datas, cidades, moedas, cotação e fusos. Pode criar um dia no roteiro para cada data. O id sai do nome e do ano (`ferias-em-gramado-2027`).
   - **Importar arquivo:** escolhe o `.json` da viagem no aparelho (Downloads, Drive…). O app confere o arquivo, mostra o resumo (quantos dias, hospedagens, trechos, pendências e gastos) e só grava depois de **Importar** (ou **Substituir**, se a viagem já existe). As regras da substituição estão na seção 3 do `docs/firestore.md`.
   - **Colar texto:** o mesmo, colando o JSON copiado do chat.
   - A conta, a versão e **Sair da conta** (dois toques).
3. **Viagem** (`viagem.html`, `viagem.js`), com o nome da viagem no título. No topo, a marca, as datas, as cidades e a situação: quantos dias faltam, o dia da viagem (pelo fuso do destino) ou "concluída". Seis abas:
   - **Roteiro:** a linha da viagem (as cidades na ordem, com a largura pelas noites; o bate-volta tracejado), a lista de dias agrupada por cidade (no celular, uma fileira que rola) e o dia escolhido. Cada dia tem a **placa de estação** (o nome local, a leitura e o nome em letras latinas, na cor da cidade; no dia de troca, as duas cidades com a seta), "Dia 7 de 21 · 7º em Tokyo, 1º em Hakone", o **pernoite** (o hotel e a linha `ESTAÇÃO:` das anotações dele), o **check-in/check-out**, os **trechos** do dia, e os blocos **Roteiro**, **Alimentação** e **Anotações**, as **pendências** e os **gastos** do dia. **Editar** abre a folha de edição do dia já no campo tocado. **+ Dia** adiciona um dia.
   - **Hospedagem:** os hotéis em ordem, com as noites e o total. **Detalhes** mostra as datas, a plataforma, o código da reserva, o valor e as anotações, com **Editar** e **Abrir no mapa** (Google Maps, pelo endereço ou pelo nome e a cidade).
   - **Transporte:** o painel de partidas (data, hora em âmbar, trecho, chegada, reserva e valor). Tocar abre os detalhes, as anotações e **Editar**. Os trechos com uma linha `PENDENTE` nas anotações ganham a marca.
   - **Gastos:** o total de hospedagem e transporte, o total dos gastos lançados (convertidos pela cotação) e a cotação (**Atualizar**). O formulário lança um gasto em moeda local ou de casa, com categoria, forma de pagamento e dia (durante a viagem, já vem no dia de hoje). Embaixo, os lançamentos por dia (com **Editar**), os totais por categoria e o gráfico por dia (tocar numa barra abre o dia).
   - **Pendências:** quantas foram resolvidas, os filtros (abertas, resolvidas, todas), a lista por tipo, com o dia (tocar abre o dia no roteiro), e o formulário para uma nova.
   - **Ajustes:** os dados da viagem (**Editar**), as **cidades** (nome local, leitura, nome em letras latinas e cor de cada uma), **Exportar arquivo** (gera o `.json` e abre o compartilhar do Android) e **Apagar a viagem** (dois toques).
4. **Perguntar ao Claude** (a 🔍 **lupa** ao lado de cada pendência, no roteiro e na aba Pendências): abre uma janela por cima da tela, com o fundo escurecido. Na primeira vez, a pendência já vai como pergunta ("como resolvo esta pendência?"): o app grava a conversa em `viagens/{id}/perguntas` e chama a tarefa PERGUNTAR pelo gatilho de API (`Servicos/GatilhoClaude.cs`). A tarefa lê a viagem inteira, pesquisa na web e grava a resposta na conversa, em alguns minutos.
   - A janela mostra "O Claude está pesquisando" enquanto espera (a tela confere a cada 15 s), depois a resposta, com as fontes, e embaixo a **caixa para continuar perguntando**. Dá para fechar e voltar depois: a lupa gira enquanto espera e fica **verde** quando a resposta chega (vermelha, se deu erro).
   - Com mais de 15 minutos sem resposta, ou com erro, aparece **Pedir de novo**. **Apagar a conversa** pede dois toques. O botão voltar do Android e o Esc fecham a janela.
   - Sem internet, a pergunta fica no aparelho e o pedido sai quando a viagem abrir de novo com internet.
   - A configuração (conta de serviço, ambiente, tarefa e `config/app`) está na seção 5.
5. **Folha de edição** (`abrirFolha`, em `comum.js`): o formulário que sobe por cima da tela, com **Salvar**, **Cancelar** e **Apagar** (dois toques). O botão voltar do Android fecha a folha antes de sair da tela.
6. **Sem internet:** a tela avisa que está mostrando o que está no aparelho. O que for gravado fica na fila e vai para a nuvem quando a conexão voltar ("Salvo. Sem internet: vai para a nuvem quando a conexão voltar.").
7. **Visual:** veio da página "Viagem ao Japão 2027" que o Claude fez antes do app (`estilo.css`), com o modo escuro do aparelho. O layout se ajusta ao celular e ao tablet.

**Testes das telas:** as páginas rodam no Chromium (Playwright) com uma réplica da ponte do C#, com a viagem do Japão, em tamanho de celular e de tablet, no modo claro e no escuro, antes e durante a viagem.

---

## 5. Perguntas ao Claude: configuração única

A lupa das pendências chama uma **tarefa do Claude** (rotina com gatilho de API), como a CORRIGIR do Provas Inteligentes: sem custo além da assinatura do Claude. Quatro passos, uma vez só. Nenhuma chave ou token passa pelo chat.

### 5.1 Conta de serviço (Cloud Shell)

A tarefa lê a viagem e grava a resposta pelo `scripts/firestore.py`, com uma conta de serviço que só tem acesso ao Firestore. No [Cloud Shell](https://shell.cloud.google.com):

```bash
gcloud config set project voa-bd19a
SA=claude-tarefas@voa-bd19a.iam.gserviceaccount.com
gcloud iam service-accounts create claude-tarefas --display-name="Claude (tarefa PERGUNTAR)"
gcloud projects add-iam-policy-binding voa-bd19a --member="serviceAccount:$SA" --role=roles/datastore.user --condition=None
gcloud iam service-accounts keys create chave.json --iam-account=$SA
base64 -w0 chave.json > chave.b64 && rm chave.json
cloudshell edit chave.b64
```

Se o `gcloud` perguntar se pode ativar uma API (IAM), responda `y`. Deixe o `chave.b64` aberto: ele vai para o passo 5.2.

### 5.2 Ambiente de nuvem do Claude

Em [claude.ai/code](https://claude.ai/code), no menu de ambientes (no topo de uma sessão), crie um ambiente novo:

- **Nome:** Voa Longe.
- **Acesso à rede:** Personalizado, com `firestore.googleapis.com` e `oauth2.googleapis.com` (mais a lista padrão de gerenciadores de pacotes). A busca na web da tarefa não depende dessa lista.
- **Variáveis de ambiente:**
  - `FIREBASE_PROJECT_ID` = `voa-bd19a`
  - `FIREBASE_SA_KEY` = o conteúdo do `chave.b64` (uma linha só)

Depois, no Cloud Shell: `rm chave.b64`. Para trocar a chave um dia, apague a atual (`gcloud iam service-accounts keys list --iam-account=$SA` e `keys delete <id>`) e repita os dois últimos comandos do 5.1.

### 5.3 A tarefa PERGUNTAR

Só dá para criar pela web, em [claude.ai/code/routines](https://claude.ai/code/routines) (criada pelo chat, a tarefa fica sem o repositório):

- **Nome:** Voa Longe: PERGUNTAR. **Repositório:** `Deraldo-Neto/voa-longe`. **Ambiente:** Voa Longe. **Modelo:** Opus 5.5 (escolha de forma explícita).
- **Prompt:** o bloco "Prompt salvo na tarefa" do `tarefas/perguntar.md`.
- **Gatilho:** API. Gere o token e **copie na hora**: ele aparece uma vez só. Copie também a URL (`https://api.anthropic.com/v1/claude_code/routines/<id>/fire`).

### 5.4 O gatilho no Firestore

No [Firestore do projeto](https://console.firebase.google.com/project/voa-bd19a/firestore/databases/-default-/data): **Iniciar coleção** `config` → documento `app` → campo `gatilhoClaude` do tipo **map**, com dois campos de texto: `url` e `token` (os do passo 5.3).

Por fim, publique as **regras** atualizadas (`firestore.rules`, que agora liberam a leitura de `config/app` e as `perguntas`): Firestore → Regras → colar → Publicar.

**Teste:** no app, toque na lupa de uma pendência. Em claude.ai/code aparece uma sessão nova da tarefa; a resposta chega ao app em alguns minutos.
