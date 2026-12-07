using VoaLonge.Paginas;

namespace VoaLonge;

public sealed class App : Application
{
    protected override Window CreateWindow(IActivationState? activationState) =>
        new(new NavigationPage(new LoginPagina()));

    /// <summary>Pega um serviço registrado no MauiProgram.</summary>
    public static T Servico<T>() where T : notnull =>
        IPlatformApplication.Current!.Services.GetRequiredService<T>();
}
