namespace VoiceBridge.App.Room;

internal sealed record Preset(string Id, string Name, Uri? Source);

internal static class RoomPresets
{
    private static Uri Asset(string name) => new("pack://application:,,,/VoiceBridge;component/Assets/RoomPresets/"+name,UriKind.Absolute);
    public static IReadOnlyList<Preset> Covers {get;} = new[] {"游戏开黑","一起听歌","深夜闲聊","咖啡时间","自习室","一起观影"}
        .Select((name,index)=>new Preset($"r{index+1}",name,Asset($"room-cover-r{index+1}.jpg"))).ToArray();
    public static IReadOnlyList<Preset> CoversWithDefault {get;} = new[]{new Preset("","自动分配",null)}.Concat(Covers).ToArray();
    public static IReadOnlyList<Preset> Avatars {get;} = Enumerable.Range(1,12)
        .Select(i=>new Preset($"p{i:00}",$"默认头像 {i}",Asset($"avatar-preset-p{i:00}.png"))).ToArray();
}
