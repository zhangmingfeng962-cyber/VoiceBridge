namespace VoiceBridge.App.Room;
public static class RoomService
{
    // Public service address only. No administrator or sender credentials are embedded.
    public static string DefaultOrigin => AppRelease.Origin;
}
