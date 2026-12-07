using VoaLonge.Servicos;

namespace VoaLonge.Paginas;

public sealed class LoginPagina : ContentPage
{
    readonly ILoginGoogle login = App.Servico<ILoginGoogle>();
    readonly Button botaoEntrar;
    readonly ActivityIndicator carregando;
    readonly Label mensagem;

    public LoginPagina()
    {
        Title = "Voa Longe";

        botaoEntrar = new Button { Text = "Entrar com Google" };
        botaoEntrar.Clicked += async (_, _) => await EntrarAsync();
        carregando = new ActivityIndicator();
        mensagem = new Label { HorizontalTextAlignment = TextAlignment.Center };

        Content = new VerticalStackLayout
        {
            Padding = 24,
            Spacing = 16,
            VerticalOptions = LayoutOptions.Center,
            Children =
            {
                new Label { Text = "✈️", FontSize = 48, HorizontalTextAlignment = TextAlignment.Center },
                new Label { Text = "Voa Longe", FontSize = 24, HorizontalTextAlignment = TextAlignment.Center },
                new Label
                {
                    Text = "Roteiro, hotéis, trens, gastos e pendências, também sem internet.",
                    FontSize = 14,
                    HorizontalTextAlignment = TextAlignment.Center,
                },
                botaoEntrar,
                carregando,
                mensagem,
                new Label
                {
                    Text = $"Versão {AppInfo.VersionString} ({AppInfo.BuildString})",
                    FontSize = 12,
                    HorizontalTextAlignment = TextAlignment.Center,
                },
            },
        };
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        if (login.EmailAtual is not null)
            await Navigation.PushAsync(PainelPagina.Inicio());
    }

    async Task EntrarAsync()
    {
        botaoEntrar.IsEnabled = false;
        carregando.IsRunning = true;
        mensagem.Text = "";
        try
        {
            await login.EntrarAsync();
            await Navigation.PushAsync(PainelPagina.Inicio());
        }
        catch (Exception e)
        {
            mensagem.Text = $"Não deu para entrar: {e.Message}";
        }
        finally
        {
            botaoEntrar.IsEnabled = true;
            carregando.IsRunning = false;
        }
    }
}
