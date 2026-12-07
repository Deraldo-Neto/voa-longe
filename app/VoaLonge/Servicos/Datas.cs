namespace VoaLonge.Servicos;

public static class Datas
{
    static readonly TimeZoneInfo Fuso = TimeZoneInfo.FindSystemTimeZoneById("America/Sao_Paulo");

    /// <summary>Data-hora ISO 8601 no fuso de São Paulo (mesmo formato do scripts/firestore.py).</summary>
    public static string ParaTextoIso(DateTimeOffset instante) =>
        TimeZoneInfo.ConvertTime(instante, Fuso).ToString("yyyy-MM-dd'T'HH:mm:sszzz");

    /// <summary>Agora, no mesmo formato (para os campos criadoEm, feitoEm, exportadaEm).</summary>
    public static string Agora() => ParaTextoIso(DateTimeOffset.UtcNow);
}
