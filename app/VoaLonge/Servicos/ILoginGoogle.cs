namespace VoaLonge.Servicos;

public interface ILoginGoogle
{
    /// <summary>Abre a escolha de conta Google e entra no Firebase. Devolve o e-mail da conta.</summary>
    Task<string> EntrarAsync();

    /// <summary>E-mail da conta logada no Firebase, ou null se ninguém estiver logado.</summary>
    string? EmailAtual { get; }

    Task SairAsync();
}
