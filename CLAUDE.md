# Voa Longe

App Android (.NET MAUI + Firebase) para planejar e acompanhar viagens. Leia `docs/projeto.md` antes de qualquer coisa.

- Formato dos dados e do arquivo da viagem (`.json` de importar e exportar): `docs/firestore.md`.
- Configuração, compilação e telas: `docs/app.md`. O APK só compila no GitHub Actions (aqui o Android SDK é bloqueado).
- Tarefa PERGUNTAR (responde às perguntas das pendências pelo app): `tarefas/perguntar.md`.
- Mudou o formato? Suba `versaoFormato` e atualize juntos `docs/firestore.md`, `app/VoaLonge/Servicos/Arquivo.cs` e `scripts/validar_viagem.py`.

## Montar o arquivo de uma viagem (planilha → app)

1. Leia a planilha (`.xlsx`, com openpyxl) ou o roteiro que a pessoa mandar.
2. Monte o JSON no formato da seção 3 do `docs/firestore.md`: textos longos com uma ideia por linha (`\n`), alertas começando com `⚠`, datas `aaaa-mm-dd`, valores como número na moeda de casa.
3. Rode `python3 scripts/validar_viagem.py arquivo.json`. Erro: corrija. Aviso: conte para a pessoa e pergunte; não "corrija" sozinho o que for decisão dela (ex.: o valor do voo).
4. Entregue o arquivo (não grave no repositório: tem códigos de reserva). No app: **Importar arquivo** ou **Colar texto**.

## Testar as telas

As telas (`app/VoaLonge/Resources/Raw/wwwroot/`) rodam no Chromium com Playwright: sirva a pasta pelo `context.route` e troque `_framework/hybridwebview.js` por uma réplica da ponte (`window.HybridWebView.InvokeDotNet`) que responde com os métodos da `Ponte` (`Paginas/PainelPagina.cs`). Teste no tamanho de celular e de tablet, claro e escuro.
