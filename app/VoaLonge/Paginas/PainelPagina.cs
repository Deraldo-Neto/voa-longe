using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using VoaLonge.Servicos;

namespace VoaLonge.Paginas;

/// <summary>
/// As telas em HTML (Resources/Raw/wwwroot): o início, com a lista de viagens, e a viagem aberta
/// (roteiro, hospedagem, transporte, gastos, pendências e ajustes).
/// O JavaScript (inicio.js e viagem.js) chama os métodos de <see cref="Ponte"/>.
/// </summary>
public sealed partial class PainelPagina : ContentPage
{
    readonly HybridWebView web;
    readonly bool raiz;
    bool jaApareceu;

    PainelPagina(string arquivo, string titulo, string? viagemId, bool raiz = false)
    {
        this.raiz = raiz;
        Title = titulo;
        if (raiz)
            NavigationPage.SetHasBackButton(this, false);
        web = new HybridWebView { HybridRoot = "wwwroot", DefaultFile = arquivo };
        web.SetInvokeJavaScriptTarget(new Ponte(this, App.Servico<ViagemDados>(), App.Servico<ILoginGoogle>(),
            App.Servico<GatilhoClaude>(), viagemId));
        Content = web;
    }

    public static PainelPagina Inicio() => new("inicio.html", "Voa Longe", null, raiz: true);

    /// <summary>
    /// Botão voltar do Android: com a folha de edição aberta, só fecha a folha. Na tela inicial, manda o app para
    /// o fundo (embaixo dela fica só o login, que traria o início de volta).
    /// </summary>
    protected override bool OnBackButtonPressed()
    {
        _ = VoltarAsync();
        return true;
    }

    async Task VoltarAsync()
    {
        try
        {
            if (await web.EvaluateJavaScriptAsync("window.voltar ? window.voltar() : false") == "true")
                return;
        }
        catch (Exception e)
        {
            System.Diagnostics.Debug.WriteLine($"Voltar pelo JavaScript falhou: {e.Message}");
        }
        if (raiz)
            Platform.CurrentActivity?.MoveTaskToBack(true);
        else if (Navigation.NavigationStack.LastOrDefault() == this)
            await Navigation.PopAsync();
    }

    public static PainelPagina Viagem(string id, string nome) => new("viagem.html", nome, id);

    /// <summary>Ao voltar de outra tela, a página busca os dados de novo.</summary>
    protected override async void OnAppearing()
    {
        base.OnAppearing();
        if (!jaApareceu)
        {
            jaApareceu = true;
            return;
        }
        try
        {
            await web.EvaluateJavaScriptAsync("window.atualizar && window.atualizar()");
        }
        catch (Exception e)
        {
            System.Diagnostics.Debug.WriteLine($"Atualizar a tela falhou: {e.Message}");
        }
    }

    [GeneratedRegex("^(dias|hospedagens|transportes|pendencias|gastos|perguntas)$")]
    private static partial Regex Colecao();

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9]{0,40}$")]
    private static partial Regex Campo();

    /// <summary>
    /// Métodos chamados pelo JavaScript. Devolvem JSON. Os parâmetros com texto livre chegam como JSON com os
    /// caracteres fora do ASCII escapados (\uXXXX): a ponte do MAUI manda os parâmetros num cabeçalho HTTP, que
    /// só aceita Latin-1 (mesma solução do Provas Inteligentes, função jsonAscii do comum.js).
    /// </summary>
    public sealed class Ponte(PainelPagina pagina, ViagemDados dados, ILoginGoogle login, GatilhoClaude gatilho, string? viagemAberta)
    {
        /// <summary>O arquivo escolhido para importar, esperando a confirmação na tela.</summary>
        static Arquivo.Conteudo? importacaoPendente;

        static readonly FilePickerFileType TiposDeArquivo = new(new Dictionary<DevicePlatform, IEnumerable<string>>
        {
            [DevicePlatform.Android] = ["application/json", "text/*", "application/octet-stream"],
        });

        // ---------- Início ----------

        /// <summary>As viagens, a conta e a versão, para a tela inicial.</summary>
        public async Task<string> Inicio()
        {
            var json = new JsonObject { ["conta"] = login.EmailAtual, ["versao"] = AppInfo.VersionString };
            try
            {
                var (viagens, doCache) = await dados.ListarViagensAsync();
                if (doCache && TemInternet())
                {
                    await dados.ReconectarAsync();
                    (viagens, doCache) = await dados.ListarViagensAsync();
                }
                json["viagens"] = new JsonArray(viagens.Select(v => (JsonNode?)v).ToArray());
                json["doCache"] = doCache;
            }
            catch (Exception e)
            {
                json["erro"] = e.Message;
            }
            return json.ToJsonString();
        }

        /// <summary>Cria uma viagem nova. Vem no formato do arquivo de importação; recusa um id que já existe.</summary>
        public async Task<string> CriarViagem(string json)
        {
            try
            {
                var conteudo = Arquivo.Ler(json);
                if (await dados.ViagemExisteAsync(conteudo.Id))
                    return Erro("Já existe uma viagem com esse nome e esse ano. Mude o nome ou apague a outra.");
                conteudo.Viagem["criadaEm"] = Datas.Agora();
                conteudo.Viagem["atualizadaEm"] = Datas.Agora();
                var gravacao = (await dados.GravarViagemAsync(conteudo.Id, conteudo.Viagem, conteudo.Colecoes)).ParaObjeto();
                gravacao["id"] = conteudo.Id;
                return gravacao.ToJsonString();
            }
            catch (FormatException e)
            {
                return Erro(e.Message);
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>Escolhe o arquivo .json da viagem no aparelho e devolve o resumo para ele confirmar.</summary>
        public async Task<string> EscolherArquivo()
        {
            try
            {
                var escolhido = await FilePicker.Default.PickAsync(new PickOptions
                {
                    PickerTitle = "Arquivo da viagem (.json)",
                    FileTypes = TiposDeArquivo,
                });
                if (escolhido is null)
                    return new JsonObject { ["ok"] = false }.ToJsonString();
                await using var fluxo = await escolhido.OpenReadAsync();
                if (fluxo.CanSeek && fluxo.Length > 10_000_000)
                    return Erro("O arquivo passa de 10 MB.");
                using var leitor = new StreamReader(fluxo);
                return await PrepararImportacaoAsync(await leitor.ReadToEndAsync(), escolhido.FileName);
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>O mesmo, com o JSON colado na tela ({ "texto": … }).</summary>
        public async Task<string> LerTextoColado(string json)
        {
            try
            {
                var texto = JsonNode.Parse(json)?["texto"]?.GetValue<string>() ?? "";
                return await PrepararImportacaoAsync(texto, null);
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        async Task<string> PrepararImportacaoAsync(string texto, string? nomeDoArquivo)
        {
            Arquivo.Conteudo conteudo;
            try
            {
                conteudo = Arquivo.Ler(texto);
            }
            catch (FormatException e)
            {
                importacaoPendente = null;
                return Erro($"Arquivo recusado: {e.Message}.");
            }
            importacaoPendente = conteudo;
            var resumo = conteudo.Resumo();
            resumo["ok"] = true;
            resumo["arquivo"] = nomeDoArquivo;
            resumo["existe"] = await dados.ViagemExisteAsync(conteudo.Id);
            return resumo.ToJsonString();
        }

        /// <summary>Grava o arquivo escolhido. As coleções do arquivo substituem as atuais; as que faltarem ficam.</summary>
        public async Task<string> ConfirmarImportacao()
        {
            if (importacaoPendente is not { } conteudo)
                return Erro("Escolha o arquivo de novo.");
            try
            {
                var existia = await dados.ViagemExisteAsync(conteudo.Id);
                if (!existia)
                    conteudo.Viagem["criadaEm"] ??= Datas.Agora();
                conteudo.Viagem["atualizadaEm"] = Datas.Agora();
                var gravacao = (await dados.GravarViagemAsync(conteudo.Id, conteudo.Viagem, conteudo.Colecoes)).ParaObjeto();
                if (gravacao["ok"]!.GetValue<bool>())
                    importacaoPendente = null;
                gravacao["id"] = conteudo.Id;
                gravacao["nome"] = conteudo.Viagem["nome"]?.DeepClone();
                return gravacao.ToJsonString();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        public void CancelarImportacao() => importacaoPendente = null;

        /// <summary>Abre a viagem ({ "id": …, "nome": … }).</summary>
        public Task Abrir(string json)
        {
            var pedido = JsonNode.Parse(json);
            var id = pedido?["id"]?.GetValue<string>() ?? "";
            var nome = pedido?["nome"]?.GetValue<string>() ?? "Viagem";
            if (!Arquivo.IdViagem().IsMatch(id))
                return Task.CompletedTask;
            return MainThread.InvokeOnMainThreadAsync(() => pagina.Navigation.PushAsync(PainelPagina.Viagem(id, nome)));
        }

        /// <summary>Sai da conta Google e volta para a tela de login.</summary>
        public async Task Sair()
        {
            await login.SairAsync();
            await MainThread.InvokeOnMainThreadAsync(() => pagina.Navigation.PopToRootAsync());
        }

        // ---------- Viagem aberta ----------

        /// <summary>A viagem aberta nesta tela, com as cinco coleções. Sem conseguir ler, vem o erro.</summary>
        public async Task<string> LerViagem()
        {
            if (viagemAberta is null)
                return Erro("Nenhuma viagem aberta.");
            try
            {
                var leitura = await dados.LerViagemAsync(viagemAberta);
                if (leitura?["doCache"]?.GetValue<bool>() == true && TemInternet())
                {
                    // Depois de uma queda, o Firestore demora a tentar de novo e só responde com o cache.
                    await dados.ReconectarAsync();
                    leitura = await dados.LerViagemAsync(viagemAberta);
                }
                if (leitura is null)
                    return Erro("Esta viagem não existe mais.");
                if (leitura["doCache"]?.GetValue<bool>() != true)
                    gatilho.PedirPendentes();
                leitura["conta"] = login.EmailAtual;
                return leitura.ToJsonString();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>
        /// Grava alguns campos de um documento: { "caminho": "viagens/x" ou "viagens/x/dias/2027-03-12",
        /// "campos": { … } }. Só a viagem aberta nesta tela.
        /// </summary>
        public async Task<string> Atualizar(string json)
        {
            try
            {
                var pedido = JsonNode.Parse(json) as JsonObject;
                var caminho = pedido?["caminho"]?.GetValue<string>() ?? "";
                if (pedido?["campos"] is not JsonObject campos || campos.Count == 0 || !CaminhoValido(caminho, documento: true))
                    return Erro("Pedido inválido.");
                if (campos.Any(c => !Campo().IsMatch(c.Key) || c.Key == "id"))
                    return Erro("Campo inválido.");
                var copia = (JsonObject)campos.DeepClone();
                if (caminho.Count(c => c == '/') == 1)
                    copia["atualizadaEm"] = Datas.Agora();
                return (await dados.AtualizarAsync(caminho, copia)).ParaJson();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>
        /// Cria um item: { "colecao": "gastos", "id": opcional, "dados": { … } }. Devolve o id.
        /// Sem id, o Firestore sorteia um (os dias usam a data).
        /// </summary>
        public async Task<string> Criar(string json)
        {
            try
            {
                var pedido = JsonNode.Parse(json) as JsonObject;
                var colecao = pedido?["colecao"]?.GetValue<string>() ?? "";
                var id = pedido?["id"]?.GetValue<string>();
                if (viagemAberta is null || !Colecao().IsMatch(colecao) || pedido?["dados"] is not JsonObject itens
                    || (id is not null && !Arquivo.IdItem().IsMatch(id)) || itens.Any(c => !Campo().IsMatch(c.Key)))
                    return Erro("Pedido inválido.");
                var (novoId, gravacao) = await dados.CriarAsync($"viagens/{viagemAberta}/{colecao}", id, (JsonObject)itens.DeepClone());
                var resposta = gravacao.ParaObjeto();
                resposta["id"] = novoId;
                return resposta.ToJsonString();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>Apaga um item da viagem aberta (caminho completo, ex.: viagens/x/gastos/abc).</summary>
        public async Task<string> Apagar(string caminho)
        {
            if (!CaminhoValido(caminho, documento: false))
                return Erro("Pedido inválido.");
            try
            {
                return (await dados.ApagarAsync(caminho)).ParaJson();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        // ---------- Perguntas ao Claude ----------

        /// <summary>
        /// Pergunta ao Claude: { "id": a conversa (para continuar) ou null (nova), "pendenciaId", "data", "titulo",
        /// "texto" }. Grava a mensagem em viagens/{id}/perguntas e chama a tarefa PERGUNTAR, que lê a viagem,
        /// pesquisa e grava a resposta na mesma conversa. Devolve o id, se a gravação deu certo e se o pedido saiu.
        /// </summary>
        public async Task<string> Perguntar(string json)
        {
            if (viagemAberta is null)
                return Erro("Nenhuma viagem aberta.");
            try
            {
                var pedido = JsonNode.Parse(json) as JsonObject;
                var texto = (pedido?["texto"]?.GetValue<string>() ?? "").Trim();
                var id = pedido?["id"]?.GetValue<string>();
                if (texto.Length > 4000)
                    return Erro("A pergunta pode ter até 4.000 caracteres.");
                var agora = Datas.Agora();
                var mensagem = new JsonObject { ["autor"] = "eu", ["texto"] = texto, ["em"] = agora };
                ViagemDados.Gravacao gravacao;
                if (id is null)
                {
                    var titulo = (pedido?["titulo"]?.GetValue<string>() ?? "").Trim();
                    var pendenciaId = pedido?["pendenciaId"]?.GetValue<string>();
                    var data = pedido?["data"]?.GetValue<string>();
                    if (titulo.Length == 0 && texto.Length == 0)
                        return Erro("Escreva a pergunta.");
                    if ((pendenciaId is not null && !Arquivo.IdItem().IsMatch(pendenciaId)) || titulo.Length > 500)
                        return Erro("Pedido inválido.");
                    var conversa = new JsonObject
                    {
                        ["titulo"] = titulo.Length > 0 ? titulo : texto[..Math.Min(texto.Length, 120)],
                        ["pendenciaId"] = pendenciaId,
                        ["data"] = data,
                        ["status"] = "aguardando",
                        ["mensagens"] = new JsonArray(mensagem),
                        ["criadaEm"] = agora,
                        ["atualizadaEm"] = agora,
                        ["erro"] = null,
                    };
                    (id, gravacao) = await dados.CriarAsync($"viagens/{viagemAberta}/perguntas", null, conversa);
                }
                else
                {
                    if (!Arquivo.IdItem().IsMatch(id) || texto.Length == 0)
                        return Erro(texto.Length == 0 ? "Escreva a pergunta." : "Pedido inválido.");
                    var caminho = $"viagens/{viagemAberta}/perguntas/{id}";
                    var atual = await dados.LerDocumentoAsync(caminho);
                    if (atual is null)
                        return Erro("Esta conversa não existe mais.");
                    var mensagens = atual["mensagens"]?.DeepClone() as JsonArray ?? new JsonArray();
                    mensagens.Add(mensagem);
                    gravacao = await dados.AtualizarAsync(caminho, new JsonObject
                    {
                        ["mensagens"] = mensagens, ["status"] = "aguardando", ["atualizadaEm"] = agora, ["erro"] = null,
                    });
                }
                var resposta = gravacao.ParaObjeto();
                resposta["id"] = id;
                if (gravacao.Ok)
                    await PedirAoClaudeAsync(id!, gravacao.NaFila, resposta);
                return resposta.ToJsonString();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>Pede de novo a resposta de uma conversa que ficou sem resposta ou deu erro: { "id": … }.</summary>
        public async Task<string> PedirDeNovo(string json)
        {
            var id = JsonNode.Parse(json)?["id"]?.GetValue<string>();
            if (viagemAberta is null || id is null || !Arquivo.IdItem().IsMatch(id))
                return Erro("Pedido inválido.");
            try
            {
                var gravacao = await dados.AtualizarAsync($"viagens/{viagemAberta}/perguntas/{id}", new JsonObject
                {
                    ["status"] = "aguardando", ["atualizadaEm"] = Datas.Agora(), ["erro"] = null,
                });
                var resposta = gravacao.ParaObjeto();
                resposta["id"] = id;
                if (gravacao.Ok)
                    await PedirAoClaudeAsync(id, gravacao.NaFila, resposta);
                return resposta.ToJsonString();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>As conversas com o Claude da viagem aberta (a tela confere enquanto espera uma resposta).</summary>
        public async Task<string> LerPerguntas()
        {
            if (viagemAberta is null)
                return Erro("Nenhuma viagem aberta.");
            try
            {
                var perguntas = await dados.LerColecaoAsync(viagemAberta, "perguntas");
                return new JsonObject { ["ok"] = true, ["perguntas"] = new JsonArray(perguntas.Select(p => (JsonNode?)p).ToArray()) }.ToJsonString();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>Chama a tarefa. Com a pergunta ainda na fila (sem internet), o pedido espera a viagem abrir de novo.</summary>
        async Task PedirAoClaudeAsync(string perguntaId, bool naFila, JsonObject resposta)
        {
            if (naFila)
            {
                GatilhoClaude.MarcarPendente(viagemAberta!, perguntaId);
                resposta["pedido"] = false;
                resposta["erroPedido"] = "sem internet: a pergunta vai para o Claude quando a conexão voltar";
                return;
            }
            var pedido = await gatilho.PedirAsync(viagemAberta!, perguntaId);
            resposta["pedido"] = pedido.Ok;
            resposta["erroPedido"] = pedido.Erro;
        }

        /// <summary>Gera o arquivo .json da viagem aberta e abre o compartilhar do Android (Drive, e-mail, Claude…).</summary>
        public async Task<string> Exportar()
        {
            if (viagemAberta is null)
                return Erro("Nenhuma viagem aberta.");
            try
            {
                var leitura = await dados.LerViagemAsync(viagemAberta);
                if (leitura is null)
                    return Erro("Esta viagem não existe mais.");
                var caminho = Path.Combine(FileSystem.CacheDirectory, $"{viagemAberta}.json");
                await File.WriteAllTextAsync(caminho, Arquivo.Montar(leitura));
                await MainThread.InvokeOnMainThreadAsync(() => Share.Default.RequestAsync(new ShareFileRequest
                {
                    Title = "Arquivo da viagem",
                    File = new ShareFile(caminho, "application/json"),
                }));
                return new JsonObject { ["ok"] = true, ["doCache"] = leitura["doCache"]?.DeepClone() }.ToJsonString();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>Apaga a viagem aberta inteira e volta para o início.</summary>
        public async Task<string> ApagarViagem()
        {
            if (viagemAberta is null)
                return Erro("Nenhuma viagem aberta.");
            try
            {
                var gravacao = await dados.ApagarViagemAsync(viagemAberta);
                if (gravacao.Ok)
                    await MainThread.InvokeOnMainThreadAsync(() => pagina.Navigation.PopAsync());
                return gravacao.ParaJson();
            }
            catch (Exception e)
            {
                return Erro(e.Message);
            }
        }

        /// <summary>Muda o título da tela (o nome da viagem): { "titulo": … }.</summary>
        public Task Titulo(string json)
        {
            var titulo = JsonNode.Parse(json)?["titulo"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(titulo))
                return Task.CompletedTask;
            return MainThread.InvokeOnMainThreadAsync(() => { pagina.Title = titulo.Length > 60 ? titulo[..60] : titulo; });
        }

        /// <summary>Abre um link no navegador ou no app certo (mapas, site do hotel): { "url": … }.</summary>
        public async Task AbrirLink(string json)
        {
            var url = JsonNode.Parse(json)?["url"]?.GetValue<string>();
            if (Uri.TryCreate(url, UriKind.Absolute, out var uri) && (uri.Scheme == "https" || uri.Scheme == "http"))
                await MainThread.InvokeOnMainThreadAsync(() => Launcher.Default.OpenAsync(uri));
        }

        // ---------- Apoio ----------

        /// <summary>
        /// Caminho de um documento da viagem aberta: viagens/{id}/{colecao}/{item}, ou o da própria viagem
        /// (viagens/{id}) quando <paramref name="documento"/> é verdadeiro.
        /// </summary>
        bool CaminhoValido(string caminho, bool documento)
        {
            var partes = caminho.Split('/');
            if (viagemAberta is null || partes.Length < 2 || partes[0] != "viagens" || partes[1] != viagemAberta)
                return false;
            if (partes.Length == 2)
                return documento;
            return partes.Length == 4 && Colecao().IsMatch(partes[2]) && Arquivo.IdItem().IsMatch(partes[3]);
        }

        static bool TemInternet() => Connectivity.Current.NetworkAccess == NetworkAccess.Internet;

        static string Erro(string mensagem) => new JsonObject { ["ok"] = false, ["erro"] = mensagem }.ToJsonString();
    }
}
