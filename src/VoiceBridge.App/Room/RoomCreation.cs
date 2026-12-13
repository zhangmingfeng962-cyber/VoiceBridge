using System.Security.Cryptography;
using VoiceBridge.Core;

namespace VoiceBridge.App.Room;

internal sealed class RoomCreation(string name, bool isPublic, string? coverId = null)
{
    public string Name { get; } = name;
    public bool Public { get; } = isPublic;
    public string? CoverId { get; } = coverId;
    public string RequestId { get; } = Guid.NewGuid().ToString("N");
    public string JoinNonce { get; } = Guid.NewGuid().ToString("N");
    public byte[] Key { get; } = RandomNumberGenerator.GetBytes(32);
    public RoomInvite? Invite { get; set; }
    public string? OwnerToken { get; set; }
}
