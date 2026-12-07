using System.Text.Json;
using System.Text.Json.Nodes;
using Android.Gms.Extensions;
using Firebase.Firestore;

namespace VoaLonge.Servicos;

/// <summary>
/// Leitura e gravação no Firestore pelo SDK nativo, com os documentos como JSON (formato em docs/firestore.md).
/// O cache offline é o do próprio Firestore: sem internet, a leitura vem do cache e a gravação fica na fila até
/// a conexão voltar, mesmo com o app fechado. Mesmo desenho do Provas Inteligentes.
/// </summary>
public sealed class ViagemDados
{
    /// <summary>As coleções de cada viagem (viagens/{id}/…). Em perguntas, as conversas com o Claude.</summary>
    public static readonly string[] Colecoes = ["dias", "hospedagens", "transportes", "pendencias", "gastos", "perguntas"];

    /// <summary>Quanto esperar a confirmação do servidor antes de considerar a gravação na fila (offline).</summary>
    static readonly TimeSpan EsperaGravacao = TimeSpan.FromSeconds(4);

    /// <summary>Uma gravação em lote do Firestore aceita até 500 operações.</summary>
    const int OperacoesPorLote = 450;

    static FirebaseFirestore Banco => FirebaseFirestore.Instance;

    public sealed record Gravacao(bool Ok, bool NaFila, string? Erro)
    {
        public JsonObject ParaObjeto() => new() { ["ok"] = Ok, ["naFila"] = NaFila, ["erro"] = Erro };
        public string ParaJson() => ParaObjeto().ToJsonString();
    }

    // ---------- Leitura ----------

    /// <summary>Todas as viagens (o documento de cada uma, com o id em "id"), e se a leitura veio do cache.</summary>
    public async Task<(List<JsonObject> Viagens, bool DoCache)> ListarViagensAsync()
    {
        var consulta = await Banco.Collection("viagens").Get(Source.Default!).AsAsync<QuerySnapshot>();
        return (ParaLista(consulta), consulta.Metadata!.IsFromCache);
    }

    /// <summary>
    /// A viagem inteira: o documento e as cinco coleções, cada documento com o id em "id".
    /// Null se a viagem não existe.
    /// </summary>
    public async Task<JsonObject?> LerViagemAsync(string viagemId)
    {
        var foto = await Banco.Document($"viagens/{viagemId}").Get(Source.Default!).AsAsync<DocumentSnapshot>();
        if (ParaJson(foto) is not { } viagem)
            return null;
        viagem["id"] = viagemId;
        var json = new JsonObject { ["viagem"] = viagem, ["doCache"] = foto.Metadata!.IsFromCache };
        foreach (var colecao in Colecoes)
        {
            var consulta = await Banco.Collection($"viagens/{viagemId}/{colecao}").Get(Source.Default!).AsAsync<QuerySnapshot>();
            json[colecao] = new JsonArray(ParaLista(consulta).Select(d => (JsonNode?)d).ToArray());
        }
        return json;
    }

    /// <summary>Lê um documento (do servidor ou, sem internet, do cache). Null se não existe.</summary>
    public async Task<JsonObject?> LerDocumentoAsync(string caminho) =>
        ParaJson(await Banco.Document(caminho).Get(Source.Default!).AsAsync<DocumentSnapshot>());

    /// <summary>Lê um documento direto do servidor, sem o cache. Sem internet, dá erro. Null se não existe.</summary>
    public async Task<JsonObject?> LerDoServidorAsync(string caminho) =>
        ParaJson(await Banco.Document(caminho).Get(Source.Server!).AsAsync<DocumentSnapshot>());

    /// <summary>Os documentos de uma coleção da viagem, com o id em "id".</summary>
    public async Task<List<JsonObject>> LerColecaoAsync(string viagemId, string colecao) =>
        ParaLista(await Banco.Collection($"viagens/{viagemId}/{colecao}").Get(Source.Default!).AsAsync<QuerySnapshot>());

    /// <summary>Se a viagem já existe (no servidor ou, sem internet, no cache).</summary>
    public async Task<bool> ViagemExisteAsync(string viagemId) =>
        (await Banco.Document($"viagens/{viagemId}").Get(Source.Default!).AsAsync<DocumentSnapshot>()).Exists();

    /// <summary>
    /// Força o Firestore a reconectar (desliga e liga a rede dele). Depois de uma queda de conexão, ele espera cada
    /// vez mais entre as tentativas e, enquanto isso, responde só com o cache, mesmo com o aparelho na internet.
    /// As gravações na fila continuam na fila.
    /// </summary>
    public async Task ReconectarAsync()
    {
        await Banco.DisableNetwork().AsAsync<Java.Lang.Object>();
        await Banco.EnableNetwork().AsAsync<Java.Lang.Object>();
    }

    // ---------- Gravação de um documento ----------

    /// <summary>Grava só os campos enviados (o documento precisa existir). Null apaga o valor do campo.</summary>
    public Task<Gravacao> AtualizarAsync(string caminho, JsonObject campos)
    {
        var mapa = new Dictionary<string, Java.Lang.Object>();
        foreach (var (chave, valor) in campos)
            mapa[chave] = ParaJava(valor)!;
        return AguardarAsync(Banco.Document(caminho).Update(mapa));
    }

    /// <summary>
    /// Cria um documento na coleção. Sem id, o Firestore sorteia um (no próprio aparelho, então funciona offline).
    /// Devolve o id junto com o resultado.
    /// </summary>
    public async Task<(string Id, Gravacao Gravacao)> CriarAsync(string colecao, string? id, JsonObject dados)
    {
        var referencia = string.IsNullOrEmpty(id) ? Banco.Collection(colecao).Document() : Banco.Collection(colecao).Document(id);
        dados.Remove("id");
        return (referencia.Id, await AguardarAsync(referencia.Set(ParaJava(dados)!)));
    }

    public Task<Gravacao> ApagarAsync(string caminho) => AguardarAsync(Banco.Document(caminho).Delete());

    // ---------- Viagem inteira (nova, importada ou apagada) ----------

    /// <summary>
    /// Grava a viagem inteira: o documento e as coleções que vierem. Cada coleção que vier substitui a atual
    /// (os documentos que não estão no arquivo são apagados); as que não vierem ficam como estão.
    /// Os itens precisam ter "id". Vai em lotes de até 450 operações.
    /// </summary>
    public async Task<Gravacao> GravarViagemAsync(string viagemId, JsonObject viagem, IReadOnlyDictionary<string, JsonArray> colecoes)
    {
        var operacoes = new List<Action<WriteBatch>>();
        var documento = (JsonObject)viagem.DeepClone();
        documento.Remove("id");
        var referenciaViagem = Banco.Document($"viagens/{viagemId}");
        operacoes.Add(lote => lote.Set(referenciaViagem, ParaJava(documento)!));

        foreach (var (colecao, itens) in colecoes)
        {
            var caminho = $"viagens/{viagemId}/{colecao}";
            var novos = new HashSet<string>();
            foreach (var item in itens.OfType<JsonObject>())
            {
                var dados = (JsonObject)item.DeepClone();
                var id = dados["id"]!.GetValue<string>();
                dados.Remove("id");
                novos.Add(id);
                var referencia = Banco.Collection(caminho).Document(id);
                operacoes.Add(lote => lote.Set(referencia, ParaJava(dados)!));
            }
            var atuais = await Banco.Collection(caminho).Get(Source.Default!).AsAsync<QuerySnapshot>();
            foreach (var foto in atuais.Documents.Where(f => !novos.Contains(f.Id)))
            {
                var referencia = foto.Reference;
                operacoes.Add(lote => lote.Delete(referencia));
            }
        }
        return await GravarEmLotesAsync(operacoes);
    }

    /// <summary>Apaga a viagem: os documentos das cinco coleções e o da viagem.</summary>
    public async Task<Gravacao> ApagarViagemAsync(string viagemId)
    {
        var operacoes = new List<Action<WriteBatch>>();
        foreach (var colecao in Colecoes)
        {
            var atuais = await Banco.Collection($"viagens/{viagemId}/{colecao}").Get(Source.Default!).AsAsync<QuerySnapshot>();
            foreach (var foto in atuais.Documents)
            {
                var referencia = foto.Reference;
                operacoes.Add(lote => lote.Delete(referencia));
            }
        }
        var referenciaViagem = Banco.Document($"viagens/{viagemId}");
        operacoes.Add(lote => lote.Delete(referenciaViagem));
        return await GravarEmLotesAsync(operacoes);
    }

    static async Task<Gravacao> GravarEmLotesAsync(List<Action<WriteBatch>> operacoes)
    {
        var naFila = false;
        foreach (var parte in operacoes.Chunk(OperacoesPorLote))
        {
            var lote = Banco.Batch();
            foreach (var operacao in parte)
                operacao(lote);
            var resultado = await AguardarAsync(lote.Commit());
            if (!resultado.Ok)
                return resultado;
            naFila |= resultado.NaFila;
        }
        return new Gravacao(true, naFila, null);
    }

    /// <summary>
    /// Espera a confirmação do servidor por alguns segundos. Sem resposta nesse tempo, a gravação
    /// já está no cache do aparelho e na fila do Firestore, que envia quando a internet voltar.
    /// </summary>
    static async Task<Gravacao> AguardarAsync(Android.Gms.Tasks.Task tarefaNativa)
    {
        var tarefa = tarefaNativa.AsAsync<Java.Lang.Object>();
        if (await Task.WhenAny(tarefa, Task.Delay(EsperaGravacao)) != tarefa)
        {
            _ = tarefa.ContinueWith(t => System.Diagnostics.Debug.WriteLine($"Gravação na fila falhou: {t.Exception}"),
                TaskContinuationOptions.OnlyOnFaulted);
            return new Gravacao(true, true, null);
        }
        try
        {
            await tarefa;
            return new Gravacao(true, false, null);
        }
        catch (Exception e)
        {
            return new Gravacao(false, false, e.Message);
        }
    }

    // ---------- Conversão Java ↔ JSON (igual ao Provas Inteligentes) ----------

    static List<JsonObject> ParaLista(QuerySnapshot consulta)
    {
        var lista = new List<JsonObject>();
        foreach (var foto in consulta.Documents)
        {
            if (ParaJson(foto) is { } json)
            {
                json["id"] = foto.Id;
                lista.Add(json);
            }
        }
        return lista;
    }

    static JsonObject? ParaJson(DocumentSnapshot foto)
    {
        if (!foto.Exists() || foto.Data is null)
            return null;
        var json = new JsonObject();
        foreach (var (chave, valor) in foto.Data)
            json[chave] = ParaJson(valor);
        return json;
    }

    // O runtime entrega os valores do Firestore de formas diferentes: tipos .NET (string, long…),
    // embrulhos .NET (JavaList, JavaDictionary) ou objetos Java genéricos. Para os objetos Java,
    // o tipo é perguntado ao próprio Java (instanceof), e não ao tipo .NET que o runtime escolheu.
    static readonly Java.Lang.Class ClasseTexto = Java.Lang.Class.ForName("java.lang.String");
    static readonly Java.Lang.Class ClasseBooleano = Java.Lang.Class.ForName("java.lang.Boolean");
    static readonly Java.Lang.Class ClasseDouble = Java.Lang.Class.ForName("java.lang.Double");
    static readonly Java.Lang.Class ClasseFloat = Java.Lang.Class.ForName("java.lang.Float");
    static readonly Java.Lang.Class ClasseNumero = Java.Lang.Class.ForName("java.lang.Number");
    static readonly Java.Lang.Class ClasseMapa = Java.Lang.Class.ForName("java.util.Map");
    static readonly Java.Lang.Class ClasseLista = Java.Lang.Class.ForName("java.util.List");
    const string ClasseTimestamp = "com.google.firebase.Timestamp";

    static JsonNode? ParaJson(object? valor) => valor switch
    {
        null => null,
        string s => s,
        bool b => b,
        long l => l,
        int i => i,
        double d => d,
        float f => f,
        System.Collections.IDictionary dicionario => DicionarioParaJson(dicionario),
        System.Collections.IList lista => ColecaoParaJson(lista),
        Java.Lang.Object java => JavaParaJson(java),
        _ => valor.ToString(),
    };

    static JsonNode? JavaParaJson(Java.Lang.Object java)
    {
        if (ClasseTexto.IsInstance(java))
            return java.ToString();
        if (ClasseBooleano.IsInstance(java))
            return Converter<Java.Lang.Boolean>(java).BooleanValue();
        if (ClasseDouble.IsInstance(java) || ClasseFloat.IsInstance(java))
            return Converter<Java.Lang.Number>(java).DoubleValue();
        if (ClasseNumero.IsInstance(java))
            return Converter<Java.Lang.Number>(java).LongValue();
        if (ClasseMapa.IsInstance(java))
            return DicionarioParaJson(
                Android.Runtime.JavaDictionary.FromJniHandle(java.Handle, Android.Runtime.JniHandleOwnership.DoNotTransfer)!);
        if (ClasseLista.IsInstance(java))
        {
            var lista = Converter<Java.Util.IList>(java);
            var json = new JsonArray();
            for (var i = 0; i < lista.Size(); i++)
                json.Add(ParaJson(lista.Get(i)));
            return json;
        }
        if (java.Class.Name == ClasseTimestamp)
            return Datas.ParaTextoIso(DateTimeOffset.FromUnixTimeSeconds(Converter<Firebase.Timestamp>(java).Seconds));
        return java.ToString();
    }

    static T Converter<T>(Java.Lang.Object java) where T : class, Android.Runtime.IJavaObject =>
        Android.Runtime.Extensions.JavaCast<T>(java)!;

    static JsonObject DicionarioParaJson(System.Collections.IDictionary dicionario)
    {
        var json = new JsonObject();
        foreach (System.Collections.DictionaryEntry par in dicionario)
            json[par.Key.ToString()!] = ParaJson(par.Value);
        return json;
    }

    static JsonArray ColecaoParaJson(System.Collections.IEnumerable itens)
    {
        var json = new JsonArray();
        foreach (var item in itens)
            json.Add(ParaJson(item));
        return json;
    }

    static Java.Lang.Object? ParaJava(JsonNode? no)
    {
        switch (no)
        {
            case null:
                return null;
            case JsonObject objeto:
                var mapa = new Java.Util.HashMap();
                foreach (var (chave, valor) in objeto)
                    mapa.Put(chave, ParaJava(valor));
                return mapa;
            case JsonArray lista:
                var java = new Java.Util.ArrayList();
                foreach (var valor in lista)
                    java.Add(ParaJava(valor));
                return java;
            case JsonValue valor:
                return valor.GetValueKind() switch
                {
                    JsonValueKind.True => Java.Lang.Boolean.True,
                    JsonValueKind.False => Java.Lang.Boolean.False,
                    JsonValueKind.Number => Numero(valor),
                    JsonValueKind.String => new Java.Lang.String(valor.GetValue<string>()),
                    _ => null,
                };
            default:
                return null;
        }
    }

    /// <summary>
    /// Número inteiro vira long; com casas decimais, double. Pelo texto do número, que funciona igual para os valores
    /// lidos de um JSON e para os criados no C# (um JsonValue de int não se deixa ler como long).
    /// </summary>
    static Java.Lang.Object Numero(JsonValue valor)
    {
        var texto = valor.ToJsonString();
        return long.TryParse(texto, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var inteiro)
            ? Java.Lang.Long.ValueOf(inteiro)
            : Java.Lang.Double.ValueOf(double.Parse(texto, System.Globalization.CultureInfo.InvariantCulture));
    }
}
