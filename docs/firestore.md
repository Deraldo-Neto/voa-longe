# Formato dos dados

> Complemento do `docs/projeto.md`. Este é o formato que o app grava no Firestore e o mesmo do **arquivo da viagem** (o `.json` de importar e exportar). Mudou o formato? Suba `versaoFormato` e atualize este arquivo, o `Servicos/Arquivo.cs` e o `scripts/validar_viagem.py` no mesmo commit.

- **Última atualização:** 24/11/2026
- **Versão do formato:** 1

---

## 1. Convenções

- **Nomes de campo:** camelCase em português, sem acento (`checkInOut`, `dataPartida`). Só letras e números: sem ponto, que o Firestore leria como campo interno.
- **Datas:** texto `aaaa-mm-dd` (`2027-03-17`). Horários: texto `HH:MM` (`08:30`); no transporte, o horário também pode ser um lembrete (`Verificar primeiro trem.`), e o app mostra o texto no lugar da hora.
- **Data e hora** (quando algo foi feito): texto ISO 8601 com fuso (`2026-11-24T15:04:12-03:00`).
- **Valores:** número, com ponto decimal (`1496.5`), na moeda de casa (`moedaCasa`). Os gastos têm a moeda de cada lançamento.
- **Textos longos** (roteiro, alimentação, anotações): **uma ideia por linha** (`\n`). O app mostra cada linha como um parágrafo e destaca:
  - linha começando com `⚠`: alerta em amarelo;
  - `VERIFICAR DISPONIBILIDADE:`, `PENDENTE:`, `ESTAÇÃO:`, `ANTES DE EMBARCAR:` e `RESERVAR:`: viram etiqueta;
  - `★`, `★★` e `★★★` no começo: estrelas Michelin;
  - links `https://…` ficam clicáveis.
- **Campo sem valor:** `null` ou texto vazio. O app aceita os dois.
- **Ids:** a viagem usa minúsculas, números e hífen (`japao-2027`). Os itens usam letras, números, `_` e `-`. Os dias usam a própria data como id.

---

## 2. Coleções

```
viagens/{viagemId}                       ← a viagem
viagens/{viagemId}/dias/{aaaa-mm-dd}     ← um dia do roteiro
viagens/{viagemId}/hospedagens/{id}
viagens/{viagemId}/transportes/{id}      ← um trecho (voo, trem, ônibus…)
viagens/{viagemId}/pendencias/{id}
viagens/{viagemId}/gastos/{id}
viagens/{viagemId}/perguntas/{id}        ← uma conversa com o Claude (a lupa de uma pendência)
config/app                               ← o gatilho da tarefa PERGUNTAR (só leitura no app)
```

### `viagens/{viagemId}`

| Campo | Tipo | Exemplo / observação |
| :- | :- | :- |
| `nome` | texto | `Viagem ao Japão` |
| `inicio`, `fim` | data | Saída de casa e chegada em casa (`2027-03-09`, `2027-04-01`) |
| `marca` | texto, até 3 caracteres | `日本`. Aparece no ícone da viagem |
| `destinos` | lista de texto | `["Tokyo", "Hakone", …]`, na ordem. Só para exibir |
| `moedaCasa`, `moedaLocal` | código ISO 4217 | `BRL`, `JPY`. Iguais = viagem numa moeda só |
| `cotacao` | número | Quanto vale **1 unidade** da moeda local na moeda de casa (`0.0318`). O app mostra por ¥ 1.000 nas moedas de valor baixo |
| `cotacaoFonte` | texto | `PTAX do Banco Central em 21/10/2026` |
| `fusoOrigem`, `fusoDestino` | fuso IANA | `America/Sao_Paulo`, `Asia/Tokyo`. Dão o "hoje" antes e durante a viagem |
| `formasPagamento` | lista de texto | `["Dinheiro", "Cartão", "Suica/Pasmo"]` |
| `notaValores` | texto | `Valores por pessoa, da planilha`. Aparece no total da aba Gastos |
| `cidades` | mapa | `{ "Tokyo": { "nomeLocal": "東京", "leitura": "とうきょう", "romaji": "TŌKYŌ", "cor": "#2a78d6" } }`. Tudo opcional: sem nome local, a placa mostra o nome; sem cor, o app usa a paleta, na ordem das cidades |
| `versaoFormato` | número | `1` |
| `criadaEm`, `atualizadaEm` | data e hora | Gravados pelo app |

### `dias/{aaaa-mm-dd}`

| Campo | Tipo | Observação |
| :- | :- | :- |
| `data` | data | Igual ao id |
| `cidades` | lista de texto | Onde o dia acontece, na ordem. Duas ou mais = dia de troca de cidade (o app marca "mala"). O nome precisa bater com o `cidade` das hospedagens |
| `local` | texto | Resumo opcional (`Tokyo/Hakone`). Sem ele, o app junta as cidades |
| `roteiro` | texto | A primeira frase (até o primeiro ponto ou parêntese) vira o título do dia |
| `alimentacao`, `anotacoes`, `checkInOut` | texto | Uma ideia por linha |

O app numera os dias pela data ("Dia 7 de 21") e calcula o "7º em Tokyo, 1º em Hakone" pelos dias seguidos em cada cidade. Um voo que sai antes do primeiro dia aparece como o dia do **Embarque**.

### `hospedagens/{id}`

| Campo | Tipo | Observação |
| :- | :- | :- |
| `cidade` | texto | Obrigatório. Dá a cor e a linha da viagem |
| `nome` | texto | Nome do hotel |
| `checkin` | data | |
| `noites` | inteiro | O check-out é `checkin + noites` |
| `bateVolta` | sim/não | Cidade visitada sem pernoite (`noites` = 0). Aparece tracejada na linha da viagem |
| `valor` | número | Na moeda de casa |
| `plataforma`, `reserva`, `endereco` | texto | O endereço (ou o nome e a cidade) vai para o **Abrir no mapa** |
| `anotacoes` | texto | A linha que começa com `ESTAÇÃO:` aparece no roteiro, no quadro do pernoite |
| `ordem` | número | Desempate entre hospedagens do mesmo dia |

### `transportes/{id}`

| Campo | Tipo | Observação |
| :- | :- | :- |
| `modo` | texto | `voo`, `trem`, `onibus`, `carro`, `barco` ou `outro` |
| `icone` | texto | Opcional (`🛫`). Sem ele, o ícone do modo |
| `de`, `para` | texto | `Aeroporto de Tóquio (Haneda)`: o que está entre parênteses vira o nome curto na linha da viagem |
| `dataPartida`, `horaPartida` | data, texto | A hora pode ser um lembrete |
| `dataChegada`, `horaChegada` | data, texto | |
| `empresa`, `reserva` | texto | |
| `valor` | número | Na moeda de casa |
| `anotacoes` | texto | Uma linha começando com `PENDENTE` marca o trecho como pendente |
| `ordem` | número | Desempate no mesmo dia |

Um voo que sai de madrugada (antes das 6h) aparece também no dia anterior, onde ele de fato pesa.

### `pendencias/{id}`

| Campo | Tipo | Observação |
| :- | :- | :- |
| `texto` | texto | Obrigatório |
| `detalhe` | texto | |
| `data` | data ou `null` | O dia do roteiro em que ela aparece. `null` = geral |
| `categoria` | texto | `Reservar ou comprar`, `Confirmar`, `Decidir`, `Preparar` ou `Outros` |
| `feito` | sim/não | |
| `feitoEm` | data e hora ou `null` | |
| `ordem` | número | |

### `gastos/{id}`

| Campo | Tipo | Observação |
| :- | :- | :- |
| `valor` | número | Maior que zero |
| `moeda` | código | `moedaLocal` ou `moedaCasa` da viagem |
| `categoria` | texto | `Alimentação`, `Transporte`, `Ingressos`, `Compras`, `Hospedagem` ou `Outros` |
| `pagamento` | texto | Uma das `formasPagamento` |
| `dia` | data ou `"antes"` | `"antes"` = antes da viagem |
| `descricao` | texto | |
| `criadoEm` | data e hora | |

Os gastos em moeda local são convertidos para a moeda de casa pela `cotacao` atual da viagem (não pela do dia do gasto).

### `perguntas/{id}`

Uma conversa com o Claude sobre uma pendência (a lupa ao lado dela). O app cria a conversa e acrescenta as mensagens do Deraldo; a tarefa PERGUNTAR (`tarefas/perguntar.md`) acrescenta as respostas.

| Campo | Tipo | Observação |
| :- | :- | :- |
| `titulo` | texto | O texto da pendência na hora da pergunta |
| `pendenciaId` | texto ou `null` | A pendência; a conversa aparece embaixo dela |
| `data` | data ou `null` | O dia da pendência |
| `status` | texto | `aguardando` (o app grava a cada mensagem), `respondida` ou `erro` (a tarefa grava) |
| `mensagens` | lista | Em ordem: `{ "autor": "eu" ou "claude", "texto", "em", "fontes" }`. O texto vazio do `eu` quer dizer "como resolvo esta pendência?". O do Claude é Markdown simples (parágrafos, listas, negrito, links). `fontes`, só no Claude: `[{ "titulo", "url" }]` |
| `erro` | texto ou `null` | O motivo, quando a tarefa não conseguiu responder |
| `criadaEm`, `atualizadaEm`, `respondidaEm` | data e hora | |

### `config/app`

Gravado à mão no console do Firebase (seção 5 do `docs/app.md`). O app só lê, direto do servidor.

| Campo | Tipo | Observação |
| :- | :- | :- |
| `gatilhoClaude` | mapa | `{ "url": "https://api.anthropic.com/v1/claude_code/routines/<id>/fire", "token": "…" }`: o gatilho de API da tarefa PERGUNTAR. O app manda só `viagem/pergunta` |

---

## 3. Arquivo da viagem (importar e exportar)

Um JSON com a viagem e as coleções em listas (as cinco da viagem e, se houver, as `perguntas`). Cada item leva o `id` (nos dias, pode faltar: vale a data; nos outros, o app cria `h001`, `t001`… para os que vierem sem).

```json
{
  "versaoFormato": 1,
  "id": "japao-2027",
  "viagem": { "nome": "Viagem ao Japão", "inicio": "2027-03-09", "fim": "2027-04-01", "moedaCasa": "BRL", "moedaLocal": "JPY", "cotacao": 0.0318 },
  "dias": [
    { "data": "2027-03-11", "cidades": ["Tokyo"], "roteiro": "Chegada em Tokyo. Direto para o hotel.", "alimentacao": "", "anotacoes": "⚠ Pouso 22h30 — conferir o último trem", "checkInOut": "Check-in em Tokyo (APA) — 15h00" }
  ],
  "hospedagens": [
    { "id": "h1", "cidade": "Tokyo", "nome": "APA Hotel Asakusa Tawaramachi Ekimae", "checkin": "2027-03-11", "noites": 6, "valor": 1350 }
  ],
  "transportes": [
    { "id": "t1", "modo": "voo", "de": "Aeroporto de Uberlândia", "para": "Aeroporto de Tóquio (Haneda)", "dataPartida": "2027-03-09", "horaPartida": "15:00", "dataChegada": "2027-03-11", "horaChegada": "22:30", "reserva": "ABC123", "valor": 4205 }
  ],
  "pendencias": [
    { "id": "p001", "texto": "Comprar o ingresso do Universal Studios", "categoria": "Reservar ou comprar", "data": "2027-03-26", "feito": false }
  ]
}
```

**Ao importar:**

- Viagem nova: entra inteira.
- Viagem que já existe (mesmo `id`): o documento da viagem é substituído, e **cada coleção que vier no arquivo substitui a atual inteira** (o que não estiver no arquivo é apagado). **Coleção que não vier fica como está.** Assim, um arquivo sem `gastos` não apaga os gastos lançados no app.
- O app confere o básico (formato, datas da viagem, ids) e recusa o arquivo com a mensagem do problema. O `scripts/validar_viagem.py` confere bem mais (seção 4 do `docs/projeto.md`).

**Ao exportar:** o arquivo sai com tudo, inclusive os gastos e o `exportadaEm`, em ordem de data. Importar o arquivo exportado devolve a viagem igual.
