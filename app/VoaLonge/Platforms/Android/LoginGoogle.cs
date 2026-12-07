using Android.OS;
using Android.Runtime;
using AndroidX.Core.Content;
using AndroidX.Credentials;
using Firebase.Auth;
using Google.Android.Libraries.Identity.GoogleId;
using Plugin.Firebase.Auth;

namespace VoaLonge.Servicos;

/// <summary>
/// Login Google pelo Credential Manager do Android, entregue ao Firebase Auth (igual ao Provas Inteligentes).
/// O Plugin.Firebase v4 tirou o login Google; o plugin continua vendo o usuário,
/// porque usa a mesma instância nativa do FirebaseAuth.
/// </summary>
public sealed class LoginGoogle : ILoginGoogle
{
    const string TipoCredencialGoogle = "com.google.android.libraries.identity.googleid.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL";

    public string? EmailAtual => CrossFirebaseAuth.Current.CurrentUser?.Email;

    public async Task<string> EntrarAsync()
    {
        var activity = Platform.CurrentActivity
            ?? throw new InvalidOperationException("O app não está em primeiro plano.");

        // Gerado a partir do google-services.json (cliente OAuth do tipo web).
        var idRecurso = activity.Resources!.GetIdentifier("default_web_client_id", "string", activity.PackageName);
        if (idRecurso == 0)
            throw new InvalidOperationException("default_web_client_id não encontrado: confira o google-services.json.");
        var idClienteWeb = activity.GetString(idRecurso);

        var pedido = new GetCredentialRequest(new List<CredentialOption>
        {
            new GetSignInWithGoogleOption(idClienteWeb, null, null),
        });
        var resposta = await PedirCredencialAsync(activity, pedido);

        var credencial = resposta.Credential;
        if (credencial.Type != TipoCredencialGoogle)
            throw new InvalidOperationException($"Credencial inesperada: {credencial.Type}");

        var google = GoogleIdTokenCredential.CreateFrom(credencial.Data);
        var credencialFirebase = GoogleAuthProvider.GetCredential(google.IdToken, null);
        var resultado = await FirebaseAuth.Instance.SignInWithCredentialAsync(credencialFirebase);
        return resultado.User?.Email ?? "";
    }

    public Task SairAsync() => CrossFirebaseAuth.Current.SignOutAsync();

    static Task<GetCredentialResponse> PedirCredencialAsync(Android.App.Activity activity, GetCredentialRequest pedido)
    {
        var tarefa = new TaskCompletionSource<GetCredentialResponse>();
        var gerenciador = CredentialManager.Create(activity);
        gerenciador.GetCredentialAsync(
            activity, pedido, new CancellationSignal(), ContextCompat.GetMainExecutor(activity)!, new Retorno(tarefa));
        return tarefa.Task;
    }

    sealed class Retorno(TaskCompletionSource<GetCredentialResponse> tarefa) : Java.Lang.Object, ICredentialManagerCallback
    {
        public void OnResult(Java.Lang.Object? result) =>
            tarefa.TrySetResult(result!.JavaCast<GetCredentialResponse>()!);

        public void OnError(Java.Lang.Object? e) =>
            tarefa.TrySetException(new InvalidOperationException(
                e?.JavaCast<Java.Lang.Throwable>()?.Message ?? "Login cancelado."));
    }
}
