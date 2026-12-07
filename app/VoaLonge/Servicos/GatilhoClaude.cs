using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace VoaLonge.Servicos;

/// <summary>
/// Chama a tarefa PERGUNTAR do Claude pelo gatilho de API (URL e token em config/app.gatilhoClaude, que só a conta
/// do Deraldo lê). Manda só "viagem/pergunta"; a tarefa busca o resto no Firestore e grava a resposta lá.
/// Sem internet, ou com a pergunta ainda na fila do Firestore, o pedido fica guardado no aparelho e é refeito
/// quando a viagem abre de novo. Mesmo desenho do PedidoCorrecao do Provas Inteligentes.
/// </summary>
public sealed class GatilhoClaude(ViagemDados dados)
{
    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(30) };
    const string ChavePendentes = "perguntasPendentes";

    public sealed record Resultado(bool Ok, string? Erro);

    /// <summary>Pede a resposta da pergunta (viagens/{viagemId}/perguntas/{perguntaId}).</summary>
    public async Task<Resultado> PedirAsync(string viagemId, string perguntaId)
    {
        var pedido = $"{viagemId}/{perguntaId}";
        try
        {
            var gatilho = (await dados.LerDoServidorAsync("config/app"))?["gatilhoClaude"];
            var url = gatilho?["url"]?.GetValue<string>()?.Trim();
            var token = gatilho?["token"]?.GetValue<string>()?.Trim();
            if (!Uri.TryCreate(url, UriKind.Absolute, out var endereco)
                || endereco.Scheme != Uri.UriSchemeHttps
                || endereco.Host != "api.anthropic.com"
                || string.IsNullOrEmpty(token))
                return Falha(pedido, "o gatilho do Claude ainda não está configurado (config/app.gatilhoClaude, seção 5 do docs/app.md)");

            using var mensagem = new HttpRequestMessage(HttpMethod.Post, endereco)
            {
                Content = new StringContent(new JsonObject { ["text"] = pedido }.ToJsonString(), Encoding.UTF8, "application/json"),
            };
            mensagem.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            mensagem.Headers.Add("anthropic-beta", "experimental-cc-routine-2026-04-01");
            mensagem.Headers.Add("anthropic-version", "2023-06-01");
            using var resposta = await Http.SendAsync(mensagem);
            if (!resposta.IsSuccessStatusCode)
                return Falha(pedido, $"o Claude recusou o pedido (HTTP {(int)resposta.StatusCode})");

            SalvarPendentes(Pendentes().Where(p => p != pedido));
            return new Resultado(true, null);
        }
        catch (Exception e)
        {
            return Falha(pedido, e.Message);
        }
    }

    /// <summary>Guarda o pedido para depois (a pergunta ainda não chegou ao servidor).</summary>
    public static void MarcarPendente(string viagemId, string perguntaId) =>
        SalvarPendentes(Pendentes().Append($"{viagemId}/{perguntaId}"));

    /// <summary>
    /// Refaz os pedidos guardados cuja pergunta já está no servidor aguardando resposta.
    /// Roda em segundo plano; sem internet, tenta de novo na próxima vez.
    /// </summary>
    public void PedirPendentes()
    {
        var pendentes = Pendentes();
        if (pendentes.Count == 0)
            return;
        _ = Task.Run(async () =>
        {
            foreach (var pedido in pendentes)
            {
                var partes = pedido.Split('/');
                if (partes.Length != 2)
                {
                    SalvarPendentes(Pendentes().Where(p => p != pedido));
                    continue;
                }
                try
                {
                    var status = (await dados.LerDoServidorAsync($"viagens/{partes[0]}/perguntas/{partes[1]}"))?["status"]?.GetValue<string>();
                    if (status == "aguardando")
                        await PedirAsync(partes[0], partes[1]);
                    else if (status is not null)
                        SalvarPendentes(Pendentes().Where(p => p != pedido));
                }
                catch (Exception e)
                {
                    System.Diagnostics.Debug.WriteLine($"Pedido pendente ao Claude falhou: {e.Message}");
                    return;
                }
            }
        });
    }

    static Resultado Falha(string pedido, string erro)
    {
        SalvarPendentes(Pendentes().Append(pedido));
        return new Resultado(false, erro);
    }

    static List<string> Pendentes() =>
        Preferences.Default.Get(ChavePendentes, "").Split(',', StringSplitOptions.RemoveEmptyEntries).ToList();

    static void SalvarPendentes(IEnumerable<string> pedidos) =>
        Preferences.Default.Set(ChavePendentes, string.Join(',', pedidos.Distinct()));
}
