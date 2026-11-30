using System.IO;
using VoiceBridge.Core;

namespace VoiceBridge.App;

internal static class AppRelease
{
    public const string BaseVersion = "0.15.0";
    public const string PreviewOrigin = "https://preview.voicebridge-room.cn";
    public const string StableOrigin = "https://voicebridge-room.cn";

    private static readonly string? PreviewVersion = ReadPreviewVersion();
    public static bool IsPreview => PreviewVersion is not null;
    public static string Version => PreviewVersion ?? BaseVersion;
    public static string Origin => IsPreview ? PreviewOrigin : StableOrigin;
    public static string Scheme => IsPreview ? "voicebridge-preview" : "voicebridge";
    public static string PackageId => IsPreview ? "VoiceBridge.Desktop.Preview" : "VoiceBridge.Desktop";
    public static string UpdateChannel => IsPreview ? "win-x64-preview" : "win-x64";
    public static string DataFolder => IsPreview ? "VoiceBridge.Preview" : "VoiceBridge";
    public static string RoamingPath(string name) => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), DataFolder, name);
    public static string LocalPath(string name) => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), DataFolder, name);
    public static ProfileStore Profiles() => new(RoamingPath("preferences.json"));

    private static string? ReadPreviewVersion()
    {
        try
        {
            var file = Path.Combine(AppContext.BaseDirectory, "voicebridge-preview.channel");
            bool previewInstall=AppContext.BaseDirectory.Split(Path.DirectorySeparatorChar).Contains("VoiceBridge.Desktop.Preview",StringComparer.OrdinalIgnoreCase);
            if (!File.Exists(file)) return previewInstall ? BaseVersion + "-beta.2" : null;
            if(new FileInfo(file).Length>80)throw new InvalidDataException("测试频道声明无效");
            var value = File.ReadAllText(file).Trim();
            const string prefix = BaseVersion + "-beta.";
            return value.StartsWith(prefix, StringComparison.Ordinal) &&
                int.TryParse(value.AsSpan(prefix.Length), out var revision) && revision is > 0 and <= 999 ? value : throw new InvalidDataException("测试频道声明无效");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { throw new InvalidOperationException("无法读取应用的发布频道",ex); }
    }
}
