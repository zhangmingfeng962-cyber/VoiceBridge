using VoiceBridge.App.Accounts;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using VoiceBridge.Core;
namespace VoiceBridge.App.Room;
public sealed record LobbyRoom(string Id, string Name, string OwnerName, int Count, int Capacity, bool Public, string? OwnerId, bool? CanJoin = null, string? CoverId = null)
{
    public bool IsFull => CanJoin == false || Count >= Capacity;
    public Uri? Cover => RoomPresets.Covers.FirstOrDefault(cover => cover.Id == CoverId)?.Source;
}
public sealed record RoomMember(string Id, string Name, bool Desktop, bool Connected, bool Microphone, bool Music, string Source, string? UserId=null, string? AvatarUrl=null, string? ShortId=null);
public static class LobbyClient
{
    public static async Task<LobbyRoom[]> ListAsync(CancellationToken token = default)
    {
        using var json = await ConnectionRoute.For(RoomService.DefaultOrigin).GetFromJsonAsync<JsonDocument>(RoomService.DefaultOrigin + "/api/lobby/rooms", token);
        return json?.RootElement.GetProperty("rooms").Deserialize<LobbyRoom[]>(RoomCipher.JsonOptions) ?? [];
    }
    public static async Task<RoomInvite> ResolveAsync(string id, CancellationToken token = default, string? origin = null)
    {
        if (!RoomCipher.IsHex(id, 32)) throw new ArgumentException("房间编号无效");
        origin ??= RoomService.DefaultOrigin;
        using var request=new HttpRequestMessage(HttpMethod.Post,origin+"/api/lobby/rooms/"+id+"/join"){Content=new StringContent("{}")};
        if(origin==RoomService.DefaultOrigin&&AccountClient.Current.Bearer is {} bearer)request.Headers.Authorization=new("Bearer",bearer);
        using var response=await ConnectionRoute.For(origin).SendAsync(request,token);
        await RoomRequestException.CheckAsync(response,"暂时无法获取入房凭据，请重试",token);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token)); var root = json.RootElement;
        return new RoomInvite(origin, id, root.GetProperty("token").GetString()!, Convert.FromHexString(root.GetProperty("key").GetString()!), true) { UsesAdmission = true };
    }
    public static string Normalize(string value)
    { if (Uri.TryCreate(value,UriKind.Absolute,out var uri) && uri.Scheme==AppRelease.Scheme && uri.Host=="invite"&&uri.UserInfo.Length==0&&uri.Port==-1&&uri.Query.Length==0&&uri.Fragment.Length==0) { string invitation=Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/')); var parsed=RoomInvite.Parse(invitation); if(parsed.Origin!=RoomService.DefaultOrigin)throw new ArgumentException("软件加入链接的服务器无效");return parsed.Link; } return value; }
    public static string? PublicId(string value)
    {
        if (!Uri.TryCreate(value.Trim(), UriKind.Absolute, out var uri)) return null;
        if (uri.Scheme == AppRelease.Scheme && uri.Host == "join" && uri.UserInfo.Length==0 && uri.Port==-1 && RoomCipher.IsHex(uri.AbsolutePath.Trim('/'), 32) && uri.Query.Length == 0 && uri.Fragment.Length == 0) return uri.AbsolutePath.Trim('/');
        if (uri.GetLeftPart(UriPartial.Authority) != RoomService.DefaultOrigin || uri.Query.Length != 0 || uri.Fragment.Length != 0) return null;
        var path = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return path.Length == 2 && path[0] == "rooms" && RoomCipher.IsHex(path[1], 32) ? path[1] : null;
    }
}
