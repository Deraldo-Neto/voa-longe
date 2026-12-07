using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace VoaLonge.Servicos;

/// <summary>
/// O arquivo da viagem (JSON, formato em docs/firestore.md, seção "Arquivo de importação"): o mesmo para importar
/// e para exportar. Assim dá para exportar, mandar para o Claude mexer e importar de volta.
/// </summary>
public static partial class Arquivo
{
    public const int VersaoFormato = 1;

    /// <summary>Id da viagem: minúsculas, números e hífen (ex.: japao-2027).</summary>
    [GeneratedRegex("^[a-z0-9][a-z0-9-]{0,59}$")]
    public static partial Regex IdViagem();

    /// <summary>Id de um item (dia, hospedagem, trecho, pendência, gasto).</summary>
    [GeneratedRegex("^[A-Za-z0-9_-]{1,60}$")]
    public static partial Regex IdItem();

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}$")]
    private static partial Regex Data();

    const int MaximoPorColecao = 2000;

    /// <summary>Prefixo dos ids gerados para os itens que vierem sem id.</summary>
    static readonly Dictionary<string, string> Prefixos = new()
    {
        ["hospedagens"] = "h", ["transportes"] = "t", ["pendencias"] = "p", ["gastos"] = "g", ["perguntas"] = "q",
    };

    public sealed record Conteudo(string Id, JsonObject Viagem, Dictionary<string, JsonArray> Colecoes)
    {
        /// <summary>Resumo para a tela confirmar a importação.</summary>
        public JsonObject Resumo()
        {
            var contagens = new JsonObject();
            foreach (var colecao in ViagemDados.Colecoes)
                contagens[colecao] = Colecoes.TryGetValue(colecao, out var itens) ? itens.Count : null;
            return new JsonObject
            {
                ["id"] = Id,
                ["nome"] = Viagem["nome"]?.DeepClone(),
                ["inicio"] = Viagem["inicio"]?.DeepClone(),
                ["fim"] = Viagem["fim"]?.DeepClone(),
                ["contagens"] = contagens,
            };
        }
    }

    /// <summary>Lê e confere o arquivo. Um problema vira FormatException, com a mensagem para mostrar na tela.</summary>
    public static Conteudo Ler(string texto)
    {
        JsonNode? raiz;
        try
        {
            raiz = JsonNode.Parse(texto, documentOptions: new JsonDocumentOptions { AllowTrailingCommas = true });
        }
        catch (JsonException e)
        {
            throw new FormatException($"o arquivo não é um JSON válido ({e.Message})");
        }
        if (raiz is not JsonObject arquivo)
            throw new FormatException("o arquivo precisa ser um objeto JSON { … }");

        var versao = arquivo["versaoFormato"];
        if (versao is not JsonValue v || !v.TryGetValue(out int numero) || numero != VersaoFormato)
            throw new FormatException($"versaoFormato precisa ser {VersaoFormato}");

        var id = Texto(arquivo["id"]);
        if (id is null || !IdViagem().IsMatch(id))
            throw new FormatException("id da viagem inválido: use minúsculas, números e hífen (ex.: japao-2027)");

        if (arquivo["viagem"] is not JsonObject viagem)
            throw new FormatException("falta o objeto \"viagem\"");
        viagem = (JsonObject)viagem.DeepClone();
        viagem.Remove("id");
        if (string.IsNullOrWhiteSpace(Texto(viagem["nome"])))
            throw new FormatException("viagem.nome não pode ficar vazio");
        var inicio = Texto(viagem["inicio"]);
        var fim = Texto(viagem["fim"]);
        if (!EhData(inicio) || !EhData(fim))
            throw new FormatException("viagem.inicio e viagem.fim precisam ser datas aaaa-mm-dd");
        if (string.CompareOrdinal(inicio, fim) > 0)
            throw new FormatException("viagem.inicio vem depois de viagem.fim");
        viagem["versaoFormato"] = VersaoFormato;

        var colecoes = new Dictionary<string, JsonArray>();
        foreach (var colecao in ViagemDados.Colecoes)
        {
            if (arquivo[colecao] is null)
                continue;
            if (arquivo[colecao] is not JsonArray itens)
                throw new FormatException($"\"{colecao}\" precisa ser uma lista [ … ]");
            if (itens.Count > MaximoPorColecao)
                throw new FormatException($"\"{colecao}\" tem mais de {MaximoPorColecao} itens");
            colecoes[colecao] = Normalizar(colecao, itens);
        }
        return new Conteudo(id, viagem, colecoes);
    }

    /// <summary>Confere os itens de uma coleção e completa os ids que faltarem. Os dias usam a data como id.</summary>
    static JsonArray Normalizar(string colecao, JsonArray itens)
    {
        var saida = new JsonArray();
        var ids = new HashSet<string>();
        var n = 0;
        foreach (var no in itens)
        {
            n++;
            if (no is not JsonObject original)
                throw new FormatException($"{colecao}: o item {n} não é um objeto {{ … }}");
            var item = (JsonObject)original.DeepClone();
            string? id;
            if (colecao == "dias")
            {
                var data = Texto(item["data"]);
                if (!EhData(data))
                    throw new FormatException($"dias: o item {n} está sem a data (aaaa-mm-dd)");
                id = Texto(item["id"]) ?? data;
                if (id != data)
                    throw new FormatException($"dias: o id do dia {data} precisa ser a própria data");
            }
            else
            {
                id = Texto(item["id"]);
                if (id is null)
                {
                    var k = n;
                    do
                        id = $"{Prefixos[colecao]}{k++:000}";
                    while (ids.Contains(id) || itens.Any(i => Texto(i?["id"]) == id));
                }
            }
            if (!IdItem().IsMatch(id!))
                throw new FormatException($"{colecao}: id inválido \"{id}\" (use letras, números, _ e -)");
            if (!ids.Add(id!))
                throw new FormatException($"{colecao}: o id \"{id}\" aparece duas vezes");
            item["id"] = id;
            saida.Add(item);
        }
        return saida;
    }

    /// <summary>O arquivo de exportação: o mesmo formato da importação, com os ids de todos os itens.</summary>
    public static string Montar(JsonObject leitura)
    {
        var viagem = (JsonObject)leitura["viagem"]!.DeepClone();
        var id = viagem["id"]!.GetValue<string>();
        viagem.Remove("id");
        var arquivo = new JsonObject
        {
            ["versaoFormato"] = VersaoFormato,
            ["id"] = id,
            ["exportadaEm"] = Datas.Agora(),
            ["viagem"] = viagem,
        };
        foreach (var colecao in ViagemDados.Colecoes)
        {
            var itens = (leitura[colecao] as JsonArray ?? new JsonArray()).OfType<JsonObject>()
                .OrderBy(i => Ordem(colecao, i), StringComparer.Ordinal)
                .Select(i => (JsonNode?)i.DeepClone());
            arquivo[colecao] = new JsonArray(itens.ToArray());
        }
        return arquivo.ToJsonString(new JsonSerializerOptions
        {
            WriteIndented = true,
            // Acentos e japonês legíveis no arquivo (o padrão escreveria ã).
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        });
    }

    /// <summary>Ordem estável no arquivo: dias pela data, o resto pela data e pela ordem.</summary>
    static string Ordem(string colecao, JsonObject item)
    {
        var data = colecao switch
        {
            "dias" => Texto(item["data"]),
            "hospedagens" => Texto(item["checkin"]),
            "transportes" => Texto(item["dataPartida"]),
            "pendencias" => Texto(item["data"]),
            "gastos" => Texto(item["dia"]),
            "perguntas" => Texto(item["criadaEm"]),
            _ => null,
        } ?? "9999";
        var ordem = item["ordem"] is JsonValue o && o.GetValueKind() == JsonValueKind.Number
            && double.TryParse(o.ToJsonString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : 0;
        return $"{data}|{ordem.ToString("0000000.###", CultureInfo.InvariantCulture)}|{Texto(item["criadoEm"])}|{Texto(item["id"])}";
    }

    static string? Texto(JsonNode? no) =>
        no is JsonValue v && v.GetValueKind() == JsonValueKind.String ? v.GetValue<string>() : null;

    static bool EhData(string? texto) =>
        texto is not null && Data().IsMatch(texto)
        && DateTime.TryParseExact(texto, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
}
