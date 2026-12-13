using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using VoiceBridge.App.Accounts;
using VoiceBridge.App.Room;
using VoiceBridge.Core;

namespace VoiceBridge.App;

internal sealed class RoomMediaPane : Grid, IDisposable
{
    private readonly WebView2CompositionControl web = new();
    private readonly RoomClient room;
    private readonly AccountClient account;
    private readonly string origin, path;
    private bool initializing, disposed, refreshingAttachment;
    private string attachedMember = "";
    public bool Ready { get; private set; }
    public event Action<bool>? AvailabilityChanged;
    public event Action? ProfileRequested;
    public event Action<bool,bool>? CaptureChanged;

    public RoomMediaPane(RoomClient room, AccountClient account)
    {
        this.room = room;
        this.account = account;
        origin = room.Invite.Origin;
        path = "/room/" + room.Invite.RoomId;
        if (origin != account.Origin) throw new InvalidOperationException("画面服务与登录服务器不一致。");
        Children.Add(web);
        Loaded += async (_, _) => await InitializeAsync();
    }

    private bool IsRoomUri(string? value) => Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && uri.GetLeftPart(UriPartial.Authority) == origin && uri.AbsolutePath == path;

    private async Task InitializeAsync()
    {
        if (initializing || disposed) return;
        initializing = true;
        try
        {
            var options = new CoreWebView2EnvironmentOptions();
            if (ConnectionRoute.Direct) options.AdditionalBrowserArguments = "--no-proxy-server";
            var folder = AppRelease.LocalPath(ConnectionRoute.Direct ? "WebView2-direct" : "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: folder, options: options);
            if (disposed) return;
            await web.EnsureCoreWebView2Async(environment);
            if (disposed) return;
            var core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NavigationStarting += (_, e) => { if (!IsRoomUri(e.Uri)) e.Cancel = true; };
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.NavigationCompleted += async (_, e) =>
            {
                if (e.IsSuccess) await SendAttachmentAsync();
                else SetAvailable(false);
            };
            core.PermissionRequested += (_, e) =>
            {
                if (e.PermissionKind == CoreWebView2PermissionKind.Microphone ||
                    e.PermissionKind == CoreWebView2PermissionKind.Camera &&
                    (!e.IsUserInitiated || !IsRoomUri(core.Source) ||
                     !Uri.TryCreate(e.Uri, UriKind.Absolute, out var requesting) ||
                     requesting.GetLeftPart(UriPartial.Authority) != origin))
                    e.State = CoreWebView2PermissionState.Deny;
            };
            core.WebMessageReceived += async (_, e) =>
            {
                if (disposed || !IsRoomUri(e.Source) || !IsRoomUri(core.Source) || !room.SessionActive) return;
                try
                {
                    using var document = JsonDocument.Parse(e.WebMessageAsJson);
                    var message = document.RootElement;
                    if (!message.TryGetProperty("type", out var type)) return;
                    switch (type.GetString())
                    {
                        case "refreshAttachment": await SendAttachmentAsync(); break;
                        case "mediaReady": SetAvailable(true); SendMembers(); break;
                        case "mediaUnavailable": SetAvailable(false); break;
                        case "openProfile": ProfileRequested?.Invoke(); break;
                        case "mediaState":
                            CaptureChanged?.Invoke(message.TryGetProperty("screen",out var screen)&&screen.ValueKind==JsonValueKind.True,
                                message.TryGetProperty("camera",out var camera)&&camera.ValueKind==JsonValueKind.True);
                            break;
                        case "memberGains" when message.TryGetProperty("gains", out var gains):
                            await room.ChangeMemberGainsAsync(gains);
                            break;
                        case "kickMember" when message.TryGetProperty("id",out var id)&&
                            RoomCipher.IsHex(id.GetString()??"",32)&&room.Room?.OwnerId==room.MemberId:
                            room.Kick(id.GetString()!);
                            break;
                    }
                }
                catch (Exception exception) when (exception is JsonException or InvalidOperationException or OperationCanceledException) { }
            };
            core.ProcessFailed += (_, _) => SetAvailable(false);
            NavigateCurrentMember();
        }
        catch (Exception ex) when (ex is WebView2RuntimeNotFoundException or InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            SetAvailable(false);
        }
    }

    private async Task SendAttachmentAsync()
    {
        if (refreshingAttachment || disposed || !room.Connected) return;
        refreshingAttachment = true;
        try
        {
            var ticket = await account.DesktopTicketAsync(room);
            Post(new { type = "attachment", ticket });
        }
        catch (Exception ex) when (ex is System.Net.Http.HttpRequestException or OperationCanceledException or InvalidOperationException or JsonException)
        {
            SetAvailable(false);
        }
        finally { refreshingAttachment = false; }
    }

    private void NavigateCurrentMember()
    {
        if (web.CoreWebView2 is null || !room.Connected || !RoomCipher.IsHex(room.MemberId, 32)) return;
        if (room.MemberId == attachedMember) return;
        SetAvailable(false);
        attachedMember = room.MemberId;
        web.Source = new Uri(room.ControllerLink + ".embedded.media");
    }

    public void Refresh()
    {
        if (disposed) return;
        NavigateCurrentMember();
        if (Ready) SendMembers();
    }

    public void FocusVideoControls(string panel) => Post(new { type = "showScreen", panel });

    private void SendMembers()
    {
        var level = room.Members.ToDictionary(member => member.Id, member =>
            member.Id == room.MemberId ? room.Audio.MicrophonePeak : room.Audio.Mix.PeakFor(member.Id));
        Post(new { type = "nativeMembers", levels = level, voice = room.Audio.Options.MemberVoice,
            music = room.Audio.Options.MemberMusic });
    }

    private void Post(object message)
    {
        if (disposed || web.CoreWebView2 is not {} core || !IsRoomUri(core.Source)) return;
        try { core.PostWebMessageAsJson(JsonSerializer.Serialize(message)); }
        catch (InvalidOperationException) { SetAvailable(false); }
    }

    private void SetAvailable(bool value) { Ready = value; AvailabilityChanged?.Invoke(value); if(!value)CaptureChanged?.Invoke(false,false); }
    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        web.Dispose();
        Children.Clear();
    }
}
