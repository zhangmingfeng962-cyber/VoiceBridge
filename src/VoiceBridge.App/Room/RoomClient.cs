using VoiceBridge.App.Accounts;
using System.IO;
using System.Net.Http;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using VoiceBridge.App.Audio;
using VoiceBridge.Core;

namespace VoiceBridge.App.Room;

public sealed partial class RoomClient : IAsyncDisposable
{
    private ClientWebSocket? socket;
    private readonly CancellationTokenSource stop = new();
    private readonly SemaphoreSlim sendGate = new(1);
    private readonly SemaphoreSlim configurationGate = new(1);
    private readonly Channel<byte[]> controls = Channel.CreateBounded<byte[]>(new BoundedChannelOptions(16) { FullMode = BoundedChannelFullMode.DropOldest });
    private readonly Channel<(byte[] Data, long Time)>[] audio = [
        Channel.CreateBounded<(byte[], long)>(new BoundedChannelOptions(6) { FullMode = BoundedChannelFullMode.DropOldest }),
        Channel.CreateBounded<(byte[], long)>(new BoundedChannelOptions(6) { FullMode = BoundedChannelFullMode.DropOldest })];
    private readonly Channel<byte> wake = Channel.CreateBounded<byte>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });
    private readonly uint[] sequences = [0, 0];
    private readonly ProfileStore profile;
    private readonly Func<string,string?> authorization;
    private readonly Func<IRoomAudio, Task> startAudio;
    private Task? sessionLoop, stateLoop;
    private string? writer, connectionId, resumeToken,transfer;
    private string joinNonce = Guid.NewGuid().ToString("N");
    private bool transferredMicrophone;
    private RoomCipher? cipher;
    private long stateSequence, controlSequence = -1, appliedRevision, configurationRevision, lastReceived, lastPing, lastPong;
    private readonly TaskCompletionSource joined = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private JsonElement members = JsonSerializer.SerializeToElement(Array.Empty<object>());
    private bool disposed, seenRoster;
    private volatile bool networkReady, running;
    private readonly object disposeGate = new();
    private Task? disposal;
    public RoomInvite Invite { get; private set; } = null!;
    public string MemberId { get; private set; } = "";
    public string Name { get; private set; } = "朋友";
    public string ControlToken { get; private set; } = "";
    public string ControllerLink => Invite.ControllerLink(MemberId, ControlToken);
    public IRoomAudio Audio { get; }
    public LobbyRoom? Room { get; private set; }
    public RoomMember[] Members => members.Deserialize<RoomMember[]>(RoomCipher.JsonOptions) ?? [];
    public long ConfigurationRevision => Interlocked.Read(ref configurationRevision);
    public string ControlNotice { get; private set; } = "";
    public string Status { get; private set; } = "未连接";
    public bool Connected => networkReady && socket?.State == WebSocketState.Open && !stop.IsCancellationRequested;
    public bool SessionActive => running && !disposed && !stop.IsCancellationRequested;
    public event Action? Changed;
    public RoomClient(ProfileStore? profileStore = null, Func<DesktopAudio, Task>? audioStart = null, Func<Action<byte,byte[]>, IRoomAudio>? audioFactory = null, Func<string,string?>? authentication = null)
    { authorization=authentication??(origin=>origin==RoomService.DefaultOrigin?AccountClient.Current.Bearer:null);profile = profileStore ?? AppRelease.Profiles(); startAudio = audioStart is null ? engine => engine.StartAsync() : engine => audioStart((DesktopAudio)engine); Audio = audioFactory?.Invoke(PublishAudio) ?? new DesktopAudio(PublishAudio); }
    public Task CreateAsync(string name, string? roomName = null, bool publicRoom = false) =>
        CreateAndJoinAsync(new RoomCreation(roomName ?? name + "的房间", publicRoom), name);

    internal async Task CreateAndJoinAsync(RoomCreation creation, string name)
    {
        if (creation.Invite is null)
        {
            string origin = RoomService.DefaultOrigin;
            using var request = new HttpRequestMessage(HttpMethod.Post, origin + "/api/rooms")
            {
                Content = new StringContent(JsonSerializer.Serialize(new { name = creation.Name, @public = creation.Public, coverId = creation.CoverId, publicKey = creation.Public ? Convert.ToHexStringLower(creation.Key) : null }), Encoding.UTF8, "application/json")
            };
            request.Headers.Add("Idempotency-Key", creation.RequestId);
            request.Headers.Add("X-VoiceBridge-Client", AppRelease.Version);
            if (authorization(origin) is {} bearer) request.Headers.Authorization = new("Bearer", bearer);
            using var created = await ConnectionRoute.For(origin).SendAsync(request, stop.Token);
            await RoomRequestException.CheckAsync(created, "房间暂时无法创建，请重试", stop.Token);
            using var json = JsonDocument.Parse(await created.Content.ReadAsStringAsync(stop.Token));
            var root = json.RootElement;
            creation.Invite = new(origin, root.GetProperty("id").GetString()!, root.GetProperty("listenToken").GetString()!, creation.Key, creation.Public);
            creation.OwnerToken = root.GetProperty("writeToken").GetString();
        }
        joinNonce = creation.JoinNonce;
        await JoinAsync(creation.Invite, name, creation.OwnerToken);
    }
    public async Task JoinAsync(RoomInvite invite, string name, string? hostToken = null, string? transferTicket = null)
    {
        if (hostToken is not null) writer = hostToken;
        Invite = invite; Name = ProfileSettings.CleanName(name); if (Name.Length == 0) Name = "朋友";
        profile.Save(profile.Read() with { Nickname = Name });
        transfer=transferTicket;
        if(transferTicket is not null){
            if(Audio is DesktopAudio desktop)desktop.StartMuted=true;
            await startAudio(Audio);
        }
        cipher = new(invite.Key, invite.RoomId); Status = "正在连接音乐房间…"; running = true;
        sessionLoop = Task.Run(SessionLoopAsync);
        try { await joined.Task.WaitAsync(TimeSpan.FromSeconds(30), stop.Token); }
        catch (TimeoutException) { throw new RoomRequestException("timeout", "入房连接超时，请检查网络后重试"); }
        if(transferTicket is null)await startAudio(Audio);
        else if(transferredMicrophone)await Audio.ApplyAsync(Audio.Options with{Microphone=true,Sharing=false});
        Audio.SetNetworkConnected(Connected); SendFlags();
        stateLoop = Task.Run(StateLoopAsync); Status = "已连接"; Changed?.Invoke();
    }
    public Task UpdateOptionsAsync(AudioOptions next)=>UpdateOptionsAsync(_=>next,true);
    public async Task UpdateOptionsAsync(Func<AudioOptions,AudioOptions> change, bool priorityMute=false)
    {
        if(priorityMute && !change(Audio.Options).Microphone) Audio.PrivacyMute();
        await configurationGate.WaitAsync(stop.Token);
        try
        {
            var current=Audio.Options;
            var next=change(current);
            Interlocked.Increment(ref configurationRevision);
            await Audio.ApplyAsync(next);
            SaveAudioPreferences();
            if(current.Microphone!=next.Microphone||current.Sharing!=next.Sharing||current.SourceId!=next.SourceId) SendFlags();
            Changed?.Invoke();
        }
        finally { configurationGate.Release(); }
    }
    public void Rename(string name) => Queue(new { type = "rename", name = ProfileSettings.CleanName(name) });
    public void Manage(string name, bool isPublic, string? coverId = null) => Queue(new { type = "room:update", name, @public = isPublic, coverId, publicKey = isPublic ? Convert.ToHexString(Invite.Key).ToLowerInvariant() : null });
    public void Kick(string member) => Queue(new { type = "member:kick", memberId = member });
    private void SaveAudioPreferences() { var value = Audio.Options; profile.Save(profile.Read() with { NoiseSuppression=value.NoiseSuppression, MicrophoneGain=value.MicrophoneGain, SpeakerGain=value.SpeakerGain, MusicGain=value.MusicGain, TalkMode=value.TalkMode, TalkKey=value.TalkKey, MicrophoneId=value.MicrophoneId, OutputId=value.OutputId }); }
    private void Queue(object value)
    {
        if (!Connected) return;
        controls.Writer.TryWrite(JsonSerializer.SerializeToUtf8Bytes(value, RoomCipher.JsonOptions)); wake.Writer.TryWrite(0);
    }
    private void SendFlags() => Queue(new { type = "flags", microphone = Audio.Options.Microphone, music = Audio.Options.Sharing, source = Audio.Inventory.Sources.FirstOrDefault(s => s.Id == Audio.Options.SourceId)?.Name ?? "" });
    private void PublishAudio(byte kind, byte[] opus)
    {
        if (!Connected || cipher is null) return;
        audio[kind].Writer.TryWrite((cipher.SealAudio(kind, MemberId, sequences[kind]++, opus), Environment.TickCount64)); wake.Writer.TryWrite(0);
    }
    private void ClearQueues()
    {
        while (controls.Reader.TryRead(out _)) { }
        foreach (var lane in audio) while (lane.Reader.TryRead(out _)) { }
        Audio.SetNetworkConnected(false); networkReady = false;
    }
    private async Task SessionLoopAsync()
    {
        int attempt = 0;
        bool renewAdmission = false;
        try
        {
            while (!stop.IsCancellationRequested)
            {
                using var transport = new ClientWebSocket(); using var sessionStop = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
                socket = transport; transport.Options.SetRequestHeader("Origin", Invite.Origin);
                if(ConnectionRoute.ProxyFor(Invite.Origin) is {} proxy)transport.Options.Proxy=proxy;
                if(authorization(Invite.Origin) is {} bearer)transport.Options.SetRequestHeader("Authorization","Bearer "+bearer); transport.Options.KeepAliveInterval = TimeSpan.FromSeconds(15); transport.Options.CollectHttpResponseDetails = true;
                try
                {
                    if (renewAdmission && Invite.UsesAdmission)
                    {
                        Invite = await LobbyClient.ResolveAsync(Invite.RoomId, sessionStop.Token, Invite.Origin);
                        renewAdmission = false;
                    }
                    var originUri = new Uri(Invite.Origin);
                    if (originUri.Scheme != "https" && !originUri.IsLoopback) throw new InvalidOperationException("房间必须使用 HTTPS");
                    string wsOrigin = Invite.Origin.Replace("https:", "wss:", StringComparison.Ordinal).Replace("http:", "ws:", StringComparison.Ordinal);
                    await transport.ConnectAsync(new Uri(wsOrigin + $"/api/rooms/{Invite.RoomId}/voice"), sessionStop.Token).WaitAsync(TimeSpan.FromSeconds(12), stop.Token);
                    object request = MemberId.Length > 0 && resumeToken is not null
                        ? new { type = "join", version = 4, chatVersion = 2, role = "desktop", token = Invite.Token, resume = new { memberId = MemberId, token = resumeToken } }
                        : transfer is {} ticket
                            ? new { type = "join", version = 4, chatVersion = 2, role = "desktop", transfer = ticket }
                            : new { type = "join", version = 4, chatVersion = 2, role = "desktop", token = Invite.Token, name = Name, hostToken = writer, canResume = true, nativeControls = true, joinNonce };
                    await SendAsync(transport, JsonSerializer.SerializeToUtf8Bytes(request, RoomCipher.JsonOptions), false, sessionStop.Token);
                    var welcomed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                    var receive = ReceiveLoopAsync(transport, welcomed, sessionStop.Token); var send = SendLoopAsync(transport, sessionStop.Token);
                    try
                    {
                        var first = await Task.WhenAny(welcomed.Task, receive, Task.Delay(15000, sessionStop.Token));
                        if (first != welcomed.Task) { if (receive.IsCompleted) await receive; throw new TimeoutException("入房响应超时"); }
                        await welcomed.Task; attempt = 0;
                        Interlocked.Exchange(ref lastReceived, Environment.TickCount64); Interlocked.Exchange(ref lastPong, Environment.TickCount64); networkReady = true; Audio.SetNetworkConnected(true); SendFlags();
                        if(chatVersion>0)Queue(new { type = "welcome:ack" });
                        SyncChat(); Status = "已连接"; joined.TrySetResult(); Changed?.Invoke();
                        await await Task.WhenAny(receive, send);
                    }
                    finally { sessionStop.Cancel(); transport.Abort(); try { await Task.WhenAll(receive, send); } catch (Exception) { } }
                }
                catch (OperationCanceledException) when (stop.IsCancellationRequested) { break; }
                catch (Exception ex) when (ex is WebSocketException or IOException or HttpRequestException or InvalidOperationException or TimeoutException or OperationCanceledException or JsonException or CryptographicException)
                {
                    ClearQueues();
                    chatVersion = 0;
                    string? terminalReason = (int)transport.HttpStatusCode switch
                    {
                        401 => "登录已失效，请重新登录",
                        403 => "房间已关闭或访问权限失效",
                        404 => "房间已关闭或邀请已过期",
                        _ => null
                    };
                    if (ex is RoomDisconnected expired && expired.Code == 4010)
                    {
                        MemberId = ""; resumeToken = null; sequences[0] = sequences[1] = 0; seenRoster = false; connectionId = null;
                        joinNonce = Guid.NewGuid().ToString("N");
                        renewAdmission = Invite.UsesAdmission;
                    }
                    if (ex is RoomDisconnected terminal) terminalReason ??= terminal.Code switch
                    {
                        4001 => "此连接已由新的连接接管",
                        4003 => "登录或房间权限已失效，请重新登录后进入",
                        4004 => "房间已关闭或邀请已过期",
                        4009 => "房间已满，最多 8 人",
                        4011 => "你已被移出房间",
                        4012 => "此账号已在另一窗口或设备加入该房间",
                        4013 => "接管邀请已过期或账号不同，请从网页重新打开软件",
                        4014 => "此连接已由新的设备接管",
                        4015 => "服务器的房间额度已满，请等其他房间空闲后重试",
                        4016 when Invite.UsesAdmission => null,
                        4016 => "邀请已过期或无效，请让朋友重新发送",
                        _ => null
                    };
                    if (ex is RoomRequestException { Code: "login_required" or "room_closed" or "room_full" or "room_capacity" or "removed" }) terminalReason = ex.Message;
                    if (terminalReason is not null)
                    {
                        Status = terminalReason;
                        joined.TrySetException(new RoomRequestException(transport.HttpStatusCode == System.Net.HttpStatusCode.NotFound ? "room_closed" : "entry_stopped", terminalReason));
                        break;
                    }
                    if (resumeToken is null && Invite.UsesAdmission) renewAdmission = true;
                    Status = joined.Task.IsCompletedSuccessfully ? "正在重连，关麦和音量选择已保留" : "正在重试入房";
                    Changed?.Invoke();
                    double delay = Math.Min(5000, 500 * Math.Pow(2, Math.Min(attempt++, 4))) * (.8 + Random.Shared.NextDouble() * .2);
                    await Task.Delay(TimeSpan.FromMilliseconds(delay), stop.Token);
                }
                finally { if (ReferenceEquals(socket, transport)) socket = null; }
            }
        }
        catch (OperationCanceledException) { }
        finally { running = false; networkReady = false; Audio.SetNetworkConnected(false); Audio.PrivacyMute(); Changed?.Invoke(); }
    }
    private async Task SendAsync(ClientWebSocket transport, byte[] data, bool binary, CancellationToken token)
    {
        await sendGate.WaitAsync(token);
        try { await transport.SendAsync(data.AsMemory(), binary ? WebSocketMessageType.Binary : WebSocketMessageType.Text, true, token); }
        finally { sendGate.Release(); }
    }
    private async Task SendLoopAsync(ClientWebSocket transport, CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            if (controls.Reader.TryRead(out var control)) { await SendAsync(transport, control, false, token); continue; }
            bool sent = false;
            for (byte kind = 0; kind < 2; kind++) if (audio[kind].Reader.TryRead(out var frame))
            {
                if (Environment.TickCount64 - frame.Time > 120 || kind == 0 && (!Audio.Options.Microphone || !Audio.Talking) || kind == 1 && !Audio.Options.Sharing) continue;
                await SendAsync(transport, frame.Data, true, token); sent = true; break;
            }
            if (!sent) await wake.Reader.ReadAsync(token);
        }
    }
    private async Task ReceiveLoopAsync(ClientWebSocket transport, TaskCompletionSource welcomed, CancellationToken token)
    {
        byte[] bytes = new byte[96000];
        while (!token.IsCancellationRequested)
        {
            int count = 0; ValueWebSocketReceiveResult result;
            do
            {
                result = await transport.ReceiveAsync(bytes.AsMemory(count), token);
                Interlocked.Exchange(ref lastReceived, Environment.TickCount64);
                if (result.MessageType == WebSocketMessageType.Close) throw new RoomDisconnected((int?)transport.CloseStatus ?? 1006);
                count += result.Count; if (count == bytes.Length && !result.EndOfMessage) throw new InvalidDataException("Room message too large.");
            } while (!result.EndOfMessage);
            if (result.MessageType == WebSocketMessageType.Binary)
            {
                if (count < 54) continue; string member = Convert.ToHexString(bytes.AsSpan(0, 16)).ToLowerInvariant(); if (member == MemberId) continue;
                try { var frame = cipher!.OpenAudio(member, bytes.AsSpan(16, count - 16)); Audio.Mix.Receive(member, frame.Kind, frame.Sequence, frame.Opus, Environment.TickCount64); }
                catch (Exception ex) when (ex is CryptographicException or ArgumentException or InvalidDataException or Concentus.OpusException) { Status = "已忽略无法解码的一路音频"; }
                continue;
            }
            using var json = JsonDocument.Parse(bytes.AsMemory(0, count)); var root = json.RootElement; string? type = root.GetProperty("type").GetString();
            switch (type)
            {
                case "welcome":
                    MemberId = root.GetProperty("id").GetString()!; ControlToken = root.GetProperty("controlToken").GetString()!;
                    chatVersion = root.TryGetProperty("chatVersion", out var negotiated) && negotiated.TryGetInt32(out int value) ? value : 0;
                    if(root.TryGetProperty("transferred",out var moved)&&moved.GetBoolean())
                    {
                        transfer=null;
                        transferredMicrophone=root.TryGetProperty("microphone",out var previousMic)&&previousMic.GetBoolean();
                        var previous=root.GetProperty("lastSequences");
                        for(var lane=0;lane<sequences.Length;lane++)sequences[lane]=checked((uint)(previous[lane].GetInt64()+1));
                    }
                    if (root.TryGetProperty("resumeToken", out var resume) && resume.ValueKind == JsonValueKind.String) resumeToken = resume.GetString();
                    if (root.TryGetProperty("resumed", out var resumed) && resumed.GetBoolean())
                    {
                        if (root.TryGetProperty("pendingControl", out var pending) && pending.ValueKind == JsonValueKind.Object) await HandleControlAsync(pending);
                    }
                    welcomed.TrySetResult(); break;
                case "pong": Interlocked.Exchange(ref lastPong, Environment.TickCount64); break;
                case "members":
                    var next = root.GetProperty("members").Clone(); var ids = next.EnumerateArray().Select(m => m.GetProperty("id").GetString()).ToHashSet();
                    foreach (var old in members.EnumerateArray()) if (!ids.Contains(old.GetProperty("id").GetString())) Audio.Mix.Remove(old.GetProperty("id").GetString()!);
                    if (!seenRoster) Audio.Mix.Notify(true);
                    else { var oldIds = members.EnumerateArray().Select(m => m.GetProperty("id").GetString()).ToHashSet(); if (ids.Except(oldIds).Any()) Audio.Mix.Notify(true); if (oldIds.Except(ids).Any()) Audio.Mix.Notify(false); }
                    foreach (var member in next.EnumerateArray()) if (member.GetProperty("id").GetString() == MemberId)
                    {
                        string name = ProfileSettings.CleanName(member.GetProperty("name").GetString());
                        if (name.Length > 0 && name != Name) { Name = name; profile.Save(profile.Read() with { Nickname = name }); }
                    }
                    seenRoster = true; members = next; Changed?.Invoke(); break;
                case "controllerAttached":
                    connectionId = root.GetProperty("connectionId").GetString(); controlSequence = -1; stateSequence = 0; appliedRevision = 0; break;
                case "controllerDetached": connectionId = null; SendFlags(); break;
                case "control": await HandleControlAsync(root); break;
                case "room": Room = root.Deserialize<LobbyRoom>(RoomCipher.JsonOptions); if (Room is not null) Invite = Invite with { Public = Room.Public }; Changed?.Invoke(); break;
                case "invitation": if (RoomCipher.IsHex(root.GetProperty("token").GetString() ?? "",64)) Invite = Invite with { Token = root.GetProperty("token").GetString()!, UsesAdmission = false }; break;
                case "room:error": Status = root.GetProperty("error").GetString() ?? "房间操作未完成"; Changed?.Invoke(); break;
                case "chat:resync": SyncChat(); break;
                case "chat:history": foreach (var message in root.GetProperty("messages").EnumerateArray()) ReadChat(message); break;
                case "chat:message": ReadChat(root); break;
                case "chat:error": RejectChat(root); break;
            }
        }
    }
    private async Task HandleControlAsync(JsonElement root)
    {
        if (connectionId is null || root.GetProperty("connectionId").GetString() != connectionId) return;
        long sequence = root.GetProperty("sequence").GetInt64(); if (sequence <= controlSequence) return;
        using var command = cipher!.OpenControl(MemberId, connectionId, root); controlSequence = sequence;
        await ApplyCommandAsync(connectionId, command.RootElement.Clone());
    }
    private async Task ApplyCommandAsync(string? connection, JsonElement command)
    {
        if (connection != connectionId) return;
        string? action = command.TryGetProperty("action", out var property) ? property.GetString() : null;
        if (action == "leave") { _ = Task.Run(async () => await DisposeAsync()); return; }
        if(action=="mute")
        {
            await UpdateOptionsAsync(options=>options with{Microphone=false},true);
            if(command.TryGetProperty("revision",out var muteRevision))appliedRevision=muteRevision.GetInt64();
            return;
        }
        if(action=="gains")
        {
            var values=command.GetProperty("gains");
            await UpdateOptionsAsync(options=>ApplyGains(options,values));
            if(command.TryGetProperty("revision",out var gainRevision))appliedRevision=gainRevision.GetInt64();
            return;
        }
        if (action == "configure")
        {
            if (command.TryGetProperty("revision", out var receivedRevision)) appliedRevision = receivedRevision.GetInt64();
            if (!command.TryGetProperty("baseRevision", out var expected) || expected.GetInt64() != ConfigurationRevision) { ControlNotice = "设置已在软件中变化，请重新操作"; return; }
            var next = command.GetProperty("options").Deserialize<AudioOptions>(new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            if (next is not null)
            {
                await configurationGate.WaitAsync(stop.Token);
                try { if (expected.GetInt64() != ConfigurationRevision) { ControlNotice = "设置已在软件中变化，请重新操作"; return; } Interlocked.Increment(ref configurationRevision); await Audio.ApplyAsync(next); SaveAudioPreferences(); ControlNotice = ""; }
                finally { configurationGate.Release(); }
            }
            else if (command.TryGetProperty("revision", out var revision)) appliedRevision = revision.GetInt64();
        }
        SendFlags(); Changed?.Invoke();
    }
    internal Task ChangeMemberGainsAsync(JsonElement gains)=>UpdateOptionsAsync(options=>ApplyGains(options,gains));

    private AudioOptions ApplyGains(AudioOptions options,JsonElement values)
    {
        static float ReadGain(JsonElement scope,string name,float fallback,float maximum)
        {
            return scope.ValueKind==JsonValueKind.Object&&scope.TryGetProperty(name,out var element)&&
                element.ValueKind==JsonValueKind.Number&&element.TryGetSingle(out var value)&&float.IsFinite(value)
                ?Math.Clamp(value,0,maximum):fallback;
        }
        Dictionary<string,float> MemberGains(string lane,Dictionary<string,float> current,float maximum)
        {
            if(values.ValueKind!=JsonValueKind.Object||!values.TryGetProperty(lane,out var updates))return current;
            var result=new Dictionary<string,float>(current);
            foreach(var member in Members)
                if(updates.ValueKind==JsonValueKind.Object&&updates.TryGetProperty(member.Id,out _))
                    result[member.Id]=ReadGain(updates,member.Id,current.GetValueOrDefault(member.Id,100),maximum);
            return result;
        }
        return options with{
            MicrophoneGain=ReadGain(values,"microphoneGain",options.MicrophoneGain,400),
            SpeakerGain=ReadGain(values,"speakerGain",options.SpeakerGain,200),
            MusicGain=ReadGain(values,"musicGain",options.MusicGain,100),
            MemberVoice=MemberGains("memberVoice",options.MemberVoice,200),
            MemberMusic=MemberGains("memberMusic",options.MemberMusic,100)
        };
    }
    private async Task StateLoopAsync()
    {
        try
        {
            while (!stop.IsCancellationRequested)
            {
                if (Connected && (Environment.TickCount64 - Interlocked.Read(ref lastReceived) > 6500 || Environment.TickCount64 - Interlocked.Read(ref lastPong) > 8000)) { socket?.Abort(); }
                else if (Connected && Environment.TickCount64 - lastPing > 2000) { lastPing = Environment.TickCount64; Queue(new { type = "ping", at = lastPing }); }
                if (Connected && connectionId is { } connection)
                {
                    var inventory = Audio.Inventory;
                    Queue(cipher!.SealControl(MemberId, connection, stateSequence++, new { options = Audio.Options, noiseSuppressionAvailable = true, clientVersion = AppRelease.Version, programCapture = OperatingSystem.IsWindowsVersionAtLeast(10,0,20348), gainPatches = true, nativeControls = true, configurationRevision = ConfigurationRevision, controlNotice = ControlNotice, microphoneReady = Audio.MicrophoneReady, outputReady = Audio.OutputReady, microphones = inventory.Microphones, outputs = inventory.Outputs, sources = inventory.Sources.Select(s => new { s.Id, s.Name, s.Active }), status = Audio.Status, microphonePeak = Audio.MicrophonePeak, talking = Audio.Talking, streams = Audio.Mix.Statistics(), speakerPeak = Audio.Mix.Peak, appliedRevision, nativePlayback = true }, true));
                }
                await Task.Delay(500, stop.Token);
            }
        }
        catch (OperationCanceledException) { }
    }
    public ValueTask DisposeAsync() { lock (disposeGate) return new(disposal ??= Task.Run(DisposeCoreAsync)); }
    private async Task DisposeCoreAsync()
    {
        if (disposed) return; disposed = true; Audio.SetNetworkConnected(false); Audio.PrivacyMute();
        try
        {
            using var deadline = new CancellationTokenSource(1000);
            if (socket is { State: WebSocketState.Open } current) await SendAsync(current, JsonSerializer.SerializeToUtf8Bytes(new { type = "leave" }), false, deadline.Token);
        }
        catch (Exception ex) when (ex is WebSocketException or OperationCanceledException or ObjectDisposedException) { }
        stop.Cancel(); socket?.Abort();
        foreach (var task in new[] { sessionLoop, stateLoop }) if (task is not null) { try { await task; } catch (Exception) { } }
        await Audio.DisposeAsync(); stop.Dispose(); sendGate.Dispose();
    }
    private sealed class RoomDisconnected(int code) : IOException("Room connection closed (" + code + ")") { public int Code { get; } = code; }
}
