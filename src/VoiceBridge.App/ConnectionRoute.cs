using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Authentication;
using VoiceBridge.App.Accounts;

namespace VoiceBridge.App;

internal static class ConnectionRoute
{
    private static readonly HttpClient SystemClient = Create(true);
    private static readonly HttpClient DirectClient = Create(false);
    private static readonly HttpClient SystemTransfers = Create(true, 20 * 60);
    private static readonly HttpClient DirectTransfers = Create(false, 20 * 60);
    private static readonly IWebProxy NoProxy = new WebProxy();
    private static volatile bool direct = ReadDirect();

    public static bool Direct => direct;

    // Callers use absolute URLs so that injected local test clients and the two allowed hosts stay explicit.
    public static HttpClient For(string origin) => direct && origin == AppRelease.Origin ? DirectClient : SystemClient;
    public static HttpClient ForTransfer(string origin) => direct && origin == AppRelease.Origin ? DirectTransfers : SystemTransfers;
    public static IWebProxy? ProxyFor(string origin) => direct && origin == AppRelease.Origin ? NoProxy : null;

    private static HttpClient Create(bool proxy, int timeoutSeconds = 18) => new(new SocketsHttpHandler
    {
        UseProxy = proxy,
        AllowAutoRedirect = false,
        ConnectTimeout = TimeSpan.FromSeconds(6),
        PooledConnectionLifetime = TimeSpan.FromMinutes(3)
    }) { Timeout = TimeSpan.FromSeconds(timeoutSeconds) };

    public static void SetDirect(bool value)
    {
        direct = value;
        var name = AppRelease.RoamingPath("connection-mode.txt");
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(name)!);
            File.WriteAllText(name, value ? "direct" : "system");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    private static bool ReadDirect()
    {
        try { return File.ReadAllText(AppRelease.RoamingPath("connection-mode.txt")).Trim() == "direct"; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
    }

    private static bool UsesLocalProxy(string origin)
    {
        try
        {
            var uri = new Uri(origin);
            var proxy = HttpClient.DefaultProxy.GetProxy(uri);
            return proxy is not null && proxy != uri && proxy.IsLoopback;
        }
        catch (Exception ex) when (ex is UriFormatException or WebException or InvalidOperationException) { return false; }
    }

    public static string Describe(Exception exception, string origin, bool useDirect)
    {
        for (Exception? current = exception; current is not null; current = current.InnerException)
        {
            if (current is AuthenticationException || current is HttpRequestException { HttpRequestError: HttpRequestError.SecureConnectionError })
                return "无法校验服务器证书。请检查 Windows 日期时间或网络后重试。";
            if (current is SocketException { SocketErrorCode: SocketError.ConnectionRefused })
                return !useDirect && UsesLocalProxy(origin)
                    ? "本机代理没有响应。可启动代理，或在「检查连接」中切换 VoiceBridge 直连。"
                    : "服务器连接被拒绝。请检查网络后重试。";
            if (current is SocketException { SocketErrorCode: SocketError.HostNotFound or SocketError.NoData })
                return "无法解析 VoiceBridge 的服务器地址。请检查网络后重试。";
            if (current is SocketException { SocketErrorCode: SocketError.TimedOut } || current is TimeoutException or OperationCanceledException)
                return "连接服务器超时。请检查网络后重试。";
        }
        return exception is HttpRequestException
            ? "目前无法连接 VoiceBridge。请点击「检查连接」。"
            : exception.GetBaseException().Message;
    }

    public static async Task<string> CheckAsync(string origin)
    {
        async Task<string> Probe(HttpClient client, bool useDirect)
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(6));
            try
            {
                using var result = await client.GetAsync(origin + "/health", limit.Token);
                return result.IsSuccessStatusCode ? "服务器可达" : "服务器回应 " + (int)result.StatusCode;
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException)
            {
                return Describe(ex, origin, useDirect);
            }
        }

        var results = await Task.WhenAll(Probe(SystemClient, false), Probe(DirectClient, true));
        return $"系统设置 · {results[0]}\n应用直连 · {results[1]}";
    }

    public static async Task<string> CheckRoomAsync(AccountClient account)
    {
        string origin = account.Origin;
        async Task<string> ResolveDnsAsync()
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(6));
            try { return (await Dns.GetHostAddressesAsync(new Uri(origin).Host, limit.Token)).Length > 0 ? "已解析" : "没有解析结果"; }
            catch (Exception ex) when (ex is SocketException or OperationCanceledException) { return Describe(ex, origin, Direct); }
        }
        async Task<string> CheckEndpointAsync(string path, string unavailable, bool login)
        {
            if (login && account.Bearer is null) return "尚未登录";
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(6));
            using var request = new HttpRequestMessage(HttpMethod.Get, origin + path);
            if (login && account.Bearer is {} bearer) request.Headers.Authorization = new("Bearer", bearer);
            try
            {
                using var response = await For(origin).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,limit.Token);
                if (login && response.StatusCode == HttpStatusCode.Unauthorized) return "登录已失效";
                return response.IsSuccessStatusCode ? "已验证" : $"{unavailable}（HTTP {(int)response.StatusCode}）";
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException) { return Describe(ex,origin,Direct); }
        }
        var results = await Task.WhenAll(ResolveDnsAsync(), CheckAsync(origin), CheckEndpointAsync("/api/me","账号服务暂不可用",true), CheckEndpointAsync("/api/lobby/rooms","大厅暂不可用",false));
        return $"当前路径 · {(Direct?"应用直连":"系统设置")}\nDNS · {results[0]}\nHTTPS · {results[1]}\n登录 · {results[2]}\n大厅 · {results[3]}";
    }
}
