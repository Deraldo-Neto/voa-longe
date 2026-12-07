using Android.App;
using Android.Content.PM;

namespace VoaLonge;

[Activity(
    Theme = "@style/Maui.SplashTheme",
    MainLauncher = true,
    LaunchMode = LaunchMode.SingleTop,
    // Teclado Bluetooth conectando ou desconectando (Keyboard, KeyboardHidden, Navigation) também fica com o app:
    // sem isso, o Android recria a tela, e ele volta ao início no meio de uma edição (lição do Provas Inteligentes).
    ConfigurationChanges = ConfigChanges.ScreenSize | ConfigChanges.Orientation | ConfigChanges.UiMode |
                           ConfigChanges.ScreenLayout | ConfigChanges.SmallestScreenSize | ConfigChanges.Density |
                           ConfigChanges.Keyboard | ConfigChanges.KeyboardHidden | ConfigChanges.Navigation)]
public class MainActivity : MauiAppCompatActivity
{
}
