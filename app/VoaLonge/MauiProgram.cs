using Microsoft.Maui.LifecycleEvents;
using VoaLonge.Servicos;
#if ANDROID
using Plugin.Firebase.Core.Platforms.Android;
#endif

namespace VoaLonge;

public static class MauiProgram
{
    public static MauiApp CreateMauiApp()
    {
        var builder = MauiApp.CreateBuilder();
        builder.UseMauiApp<App>();

        builder.ConfigureLifecycleEvents(eventos =>
        {
#if ANDROID
            eventos.AddAndroid(android => android.OnCreate((activity, _) =>
                CrossFirebase.Initialize(activity, () => Platform.CurrentActivity!)));
#endif
        });

        builder.Services.AddSingleton<ILoginGoogle, LoginGoogle>();
        builder.Services.AddSingleton<ViagemDados>();
        builder.Services.AddSingleton<GatilhoClaude>();

        return builder.Build();
    }
}
