using System.Net.Http;
using System.Text.Json;

namespace VoiceBridge.App.Room;

internal sealed class RoomRequestException(string code, string message) : InvalidOperationException(message)
{
    public string Code { get; } = code;

    public static async Task CheckAsync(HttpResponseMessage response, string fallback, CancellationToken token)
    {
        if (response.IsSuccessStatusCode) return;
        int status = (int)response.StatusCode;
        string code = status == 401 ? "login_required" : status == 404 ? "room_closed" : "request_failed";
        try
        {
            using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
            if (body.RootElement.TryGetProperty("code", out var named) && named.GetString() is {} value) code = value;
            else if (body.RootElement.TryGetProperty("error", out var pretty)) code = pretty.GetString() switch
            {
                "Too many active rooms" => "room_capacity",
                "Please wait before creating another room" => "create_rate_limited",
                "Room full" => "room_full",
                _ => code
            };
        }
        catch (JsonException) { }
        catch (InvalidOperationException) { }
        string message = code switch
        {
            "login_required" => "登录已失效，请重新登录",
            "room_capacity" => "服务器的房间额度已满，请等其他房间空闲后重试",
            "room_full" => "房间已满，最多 8 人",
            "room_closed" => "房间已关闭或邀请已过期",
            "removed" => "你已被移出房间",
            "create_rate_limited" => response.Headers.RetryAfter?.Delta is {} wait
                ? $"建房操作过于频繁，请在 {Math.Ceiling(wait.TotalSeconds)} 秒后重试" : "建房操作过于频繁，请稍后重试",
            "join_rate_limited" => "入房操作过于频繁，请稍后重试",
            "request_conflict" => "房间资料已更改，请重新发起建房",
            _ => fallback
        };
        throw new RoomRequestException(code, message);
    }
}
