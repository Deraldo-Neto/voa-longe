# Voa Longe: documento do projeto

> **Como usar este documento:** ao abrir uma sessão nova com o Claude, peça para ele ler `docs/projeto.md` antes de qualquer coisa. Ele é atualizado a cada decisão.

- **Última atualização:** 24/11/2026
- **Status (07/12/2026):** configuração única feita (Firebase **Voa Longe**, id `voa-bd19a`; app Android com a keystore do Provas; secrets) e primeiro APK assinado na Release `v0.1.4`. Falta o teste no aparelho: login, importar o arquivo do Japão e editar sem internet.

---

## 1. Objetivo

Um app Android para planejar e acompanhar viagens, começando pela **viagem ao Japão (09/03 a 01/04/2027)** e servindo para as próximas:

- Roteiro dia a dia, hospedagens, transporte, gastos e pendências, num lugar só.
- Funciona **sem internet** durante a viagem, e o que for mudado sem conexão vai para a nuvem depois.
- Genérico: qualquer destino, moeda e fuso. Os detalhes do Japão (nomes em kanji, cores das cidades, iene) são dados da viagem, e não código.
- Conversa bem com o Claude: a viagem entra e sai como um arquivo `.json`, que o Claude monta a partir da planilha ou revisa.

## 2. De onde veio

- **Planilhas de roteiro** no Google Drive ("Roteiro de viagem", "Roteiro de viagem - Londres, 2024"): um bloco por trecho (partida, chegada, confirmação), por hotel (check-in, diárias, confirmação) e por dia (horário, descrição, distância, observações).
- **Japão:** planilha `.xlsx` com as abas Visão geral, Visão detalhada e Transporte, revisada com o Claude (datas corrigidas, avisos de horário de trem, estação mais perto de cada hotel). Sempre trocar com o Claude como `.xlsx`, não CSV (o CSV estraga emoji e acentos).
- **Página "Viagem ao Japão 2027"** feita no Claude, com as abas Roteiro, Hospedagem, Transporte, Gastos e Pendências. O app reaproveita o visual e a lógica dela. Os dados foram exportados (`viagem-japao-roteiro.md`) e convertidos para o arquivo da viagem com `migracao/converter_pagina_claude.py`.
- **Provas Inteligentes** (`Deraldo-Neto/provas-inteligentes`): o app de provas de japonês. Este projeto copia a arquitetura dele (MAUI + Firebase + HybridWebView + GitHub Actions), que já está testada no aparelho.

---

## 3. Funcionalidades da v1

1. Lista de viagens, com a contagem regressiva ou o "em viagem".
2. Criar viagem no app (nome, datas, cidades, moedas, cotação, fusos e os dias em branco).
3. Importar e exportar o arquivo da viagem (`.json`), escolhido no aparelho ou colado.
4. Roteiro: a linha da viagem por cidade, os dias com a placa de estação, o pernoite, o check-in/out, os trechos do dia, roteiro, alimentação, anotações, pendências e gastos do dia. Durante a viagem, abre no dia de hoje (no fuso do destino).
5. Hospedagem e transporte: listas com os detalhes, criar, editar e apagar, e "Abrir no mapa".
6. Gastos em moeda local ou de casa, convertidos pela cotação, com totais por categoria e por dia.
7. Pendências por tipo e por dia, com filtros.
8. Ajustes: dados da viagem, nome local e cor das cidades, exportar e apagar.
9. Offline: leitura do cache e gravação na fila do Firestore.
10. **Perguntar ao Claude** (07/12/2026): em cada pendência, o ✨ **Perguntar** manda a pergunta, com a viagem inteira como contexto, para a tarefa PERGUNTAR, que pesquisa na web e responde embaixo da pendência, em alguns minutos. Dá para continuar a conversa.

Telas em detalhe: seção 4 do `docs/app.md`.

---

## 4. Arquitetura

```mermaid
flowchart LR
  P["Planilha .xlsx<br/>(ou a viagem exportada)"] -->|"o Claude converte e valida<br/>(scripts/validar_viagem.py)"| J["Arquivo da viagem<br/>.json"]
  J -->|Importar| A["App Android<br/>.NET MAUI + HybridWebView<br/>(cache offline do Firestore)"]
  A <-->|lê e grava| F[("Firebase<br/>Firestore + Auth<br/>plano Spark")]
  A -->|Exportar| J
  A -->|"POST /fire (viagem/pergunta)"| T["Claude: tarefa PERGUNTAR<br/>gatilho de API"]
  T <-->|lê a viagem, grava a resposta| F
  GH["GitHub Actions"] -->|APK assinado na Release| A
```

- **App:** .NET MAUI (C#), só Android, igual ao Provas. As telas são HTML dentro do app (`wwwroot/`); o C# faz o login, o Firestore, os arquivos e os links (`Paginas/PainelPagina.cs`, classe `Ponte`).
- **Firebase (plano Spark, gratuito):** projeto próprio, **Voa Longe** (id `voa-bd19a`), com o Firestore e o login Google. Só a conta Google do Deraldo acessa (`firestore.rules`).
- **Tarefa PERGUNTAR do Claude** (`tarefas/perguntar.md`): responde às perguntas das pendências. O app chama pelo gatilho de API (URL e token em `config/app`, como a CORRIGIR do Provas) mandando só `viagem/pergunta`; a tarefa lê a viagem com uma conta de serviço (`scripts/firestore.py` e `scripts/pergunta.py`), pesquisa na web e grava a resposta. Ela só responde: não muda a viagem. Configuração: seção 5 do `docs/app.md`.
- **Montar ou revisar a viagem inteira** continua pelo arquivo da viagem (seção 5).
- **Compilação:** GitHub Actions, com a keystore fixa nos Secrets. O APK sai numa Release.

---

## 5. O Claude e o arquivo da viagem

**Montar uma viagem a partir da planilha:**

1. Mande a planilha (`.xlsx`) ou o roteiro para o Claude e peça o arquivo da viagem.
2. O Claude monta o JSON no formato do `docs/firestore.md` (seção 3), confere com `python3 scripts/validar_viagem.py viagem.json` e conta o que o validador avisou. Os avisos são cruzamentos: noite sem hotel ou em dois hotéis, dia faltando no roteiro, cidade do dia que não bate com o hotel, pendência num dia que não existe, trecho que chega antes de sair, valor de ida e volta contado duas vezes.
3. No app: **Importar arquivo** (ou **Colar texto**).

**Revisar uma viagem que já está no app:** em Ajustes, **Exportar arquivo** e mande ao Claude. A versão que ele devolver entra por **Importar arquivo** e substitui o que veio no arquivo (seção 3 do `docs/firestore.md`). Os gastos lançados no app só são substituídos se o arquivo trouxer a lista de gastos.

**Arquivos com dados pessoais** (códigos de reserva) não vão para o repositório: a pasta `dados/` está no `.gitignore`.

---

## 6. Dados

Formato completo em **`docs/firestore.md`**. Resumo:

| Caminho | Conteúdo |
| :- | :- |
| `viagens/{id}` | Nome, datas, cidades, moedas e cotação, fusos, formas de pagamento, nome local e cor de cada cidade |
| `viagens/{id}/dias/{aaaa-mm-dd}` | Cidades do dia, roteiro, alimentação, anotações, check-in/out |
| `viagens/{id}/hospedagens/{id}` | Cidade, hotel, check-in, noites, bate-volta, valor, reserva, anotações |
| `viagens/{id}/transportes/{id}` | Meio, de, para, saída, chegada, reserva, valor, anotações |
| `viagens/{id}/pendencias/{id}` | Texto, tipo, dia, feita ou não |
| `viagens/{id}/gastos/{id}` | Valor, moeda, categoria, pagamento, dia, descrição |

---

## 7. Segurança

- **App:** login Google pelo Firebase Authentication. As regras do Firestore liberam só a conta do Deraldo (e-mail verificado e login pelo Google), e só dentro de `viagens/`.
- **Para publicar uma mudança nas regras:** console do Firebase → Firestore → Regras → colar o `firestore.rules` → Publicar.
- **Keystore do APK:** nos Secrets do GitHub, nunca no repositório.
- **`google-services.json`:** vai no repositório. Não é segredo (vai dentro de todo APK); quem protege os dados são as regras.

---

## 8. Decisões tomadas

| Decisão | Motivo |
| :- | :- |
| App Android em .NET MAUI, como o Provas | "Fica mais bem feito" (escolha do Deraldo, 24/11/2026). Mesma arquitetura já testada no aparelho |
| Nome **Voa Longe** (o app, o projeto do Firebase e o repositório `Deraldo-Neto/voa-longe`) | Escolha do Deraldo, 07/12/2026. Pacote Android `com.deraldoneto.voalonge` |
| Firebase em projeto novo | Regras, cota e configuração separadas; um app não afeta o outro |
| Só a conta do Deraldo | Escolha do Deraldo. Compartilhar a viagem com outra pessoa fica para depois (seção 9) |
| Telas em HTML (HybridWebView), com o visual da página do Claude | Reaproveita a página "Viagem ao Japão 2027", já aprovada, e a ponte do Provas |
| Sem banco local: cache offline do Firestore | Como no Provas: sem código de sincronização |
| Viagem entra e sai como arquivo `.json` | O Claude monta a partir da planilha e revisa a viagem sem precisar de acesso ao Firestore |
| Importar substitui coleção por coleção; coleção ausente fica | Um arquivo do Claude sem gastos não apaga os gastos lançados no app |
| Detalhes do destino (kanji, cores, moeda, fuso) nos dados, não no código | O app serve para qualquer viagem |
| Dia da viagem pelo fuso do destino | Em Tóquio, o "hoje" muda 12 horas antes de Brasília |
| Valores em moeda de casa; gastos na moeda de cada lançamento, convertidos pela cotação atual | Simples, e a cotação se atualiza em um lugar só |
| O "7º em Tokyo" e o número do dia calculados pelo app | Não ficam errados quando um dia muda |
| Perguntas ao Claude por uma tarefa com gatilho de API, e não pela API paga | Escolha do Deraldo (07/12/2026): sem custo além da assinatura, com busca na web. A resposta leva alguns minutos em vez de segundos |
| A tarefa PERGUNTAR só responde, sem mudar a viagem | Quem decide o roteiro é o Deraldo; a resposta diz o que mudar e onde |

---

## 9. Em aberto

1. **Valor do voo:** os dois trechos do voo (ida e volta) têm a mesma reserva e o mesmo valor (R$ 4.205,00). Se esse for o preço da ida e volta, ele está somado duas vezes no total (R$ 8.410,00). Conferir e corrigir no app (Transporte → o trecho → Editar).
2. **Trecho Uberlândia–São Paulo** do voo: pendente com a companhia (pendência e anotação no primeiro trecho).
3. **Horários dos trens:** os cinco trechos de trem ainda têm lembretes no lugar do horário. A revisão anual da malha (ダイヤ改正) deve sair em dez/2026 e cair durante a viagem (13 ou 20/03).
4. **Compartilhar a viagem** com outra pessoa (cada um com a própria conta): exige uma lista de participantes por viagem nas regras e no app.
5. **Acesso direto do Claude** à viagem no Firestore (conta de serviço), se o caminho pelo arquivo ficar trabalhoso.

---

## 10. Próximos passos

1. ✅ Código da v1: app, telas, regras, workflow, formato dos dados, conversor da página do Claude e validador.
2. ✅ Viagem do Japão convertida para o arquivo da viagem (21 dias, 6 hospedagens, 7 trechos, 39 pendências) e validada.
3. Configuração única (seção 2 do `docs/app.md`): ✅ projeto no Firebase (`voa-bd19a`, 07/12); ✅ app Android com o SHA-1 da keystore do Provas e `google-services.json` no repositório (07/12); ✅ secrets do GitHub (07/12).
4. ✅ Primeira compilação pelo GitHub Actions: APK assinado na Release `v0.1.4` (07/12). Falta instalar.
5. Teste no aparelho: login, importar o arquivo do Japão, editar sem internet e conferir que sincroniza depois.
6. Conferir os itens da seção 9.
7. Perguntas ao Claude (07/12): ✅ app, scripts e instruções da tarefa. Falta a configuração da seção 5 do `docs/app.md` (conta de serviço, ambiente, tarefa e `config/app`) e o primeiro teste.

---

## Estrutura do repositório

```
docs/projeto.md                    ← este documento
docs/firestore.md                  ← formato dos dados e do arquivo da viagem
docs/app.md                        ← configuração, compilação e o que cada tela faz
firestore.rules                    ← regras de segurança
scripts/validar_viagem.py          ← confere o arquivo da viagem antes de importar
scripts/firestore.py               ← Firestore pela API REST, com a conta de serviço (tarefa PERGUNTAR)
scripts/pergunta.py                ← lê a pergunta com o contexto da viagem e grava a resposta
tarefas/perguntar.md               ← instruções e prompt da tarefa PERGUNTAR
migracao/converter_pagina_claude.py ← converte o export da página "Viagem ao Japão 2027"
app/VoaLonge/                       ← solução .NET MAUI
app/ci/                            ← google-services de exemplo, só para o CI compilar
.github/workflows/android.yml      ← compilação e assinatura do APK
```

---

## Referências

- [Firebase: preços e limites do plano Spark](https://firebase.google.com/pricing)
- [Firestore: uso e limites](https://firebase.google.com/docs/firestore/quotas)
- [Firestore: dados offline](https://firebase.google.com/docs/firestore/manage-data/enable-offline)
- [Plugin.Firebase (NuGet)](https://www.nuget.org/packages/Plugin.Firebase)
- [.NET MAUI: HybridWebView](https://learn.microsoft.com/dotnet/maui/user-interface/controls/hybridwebview)
- [GitHub Actions: cobrança e minutos incluídos](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
