using VoiceBridge.Core;

namespace VoiceBridge.App.Room;

internal sealed record RoomTarget(string RoomId, RoomInvite? Invite, string? Transfer)
{
    public static RoomTarget Parse(string input)
    {
        var value=input.Trim();
        if (value.Length>2048) throw new ArgumentException("软件入房链接太长");
        if (Uri.TryCreate(value,UriKind.Absolute,out var launch)&&launch.Scheme==AppRelease.Scheme)
        {
            if(launch.Port!=-1||launch.UserInfo.Length!=0)throw new ArgumentException("软件入房链接无效");
            if(launch.Host=="handoff"&&launch.Query.Length==0)
            {
                var path=launch.AbsolutePath.Trim('/').Split('/');
                var audio=launch.Fragment.TrimStart('#').Split('.');
                if(path.Length==2&&audio.Length==2&&RoomCipher.IsHex(path[0],32)&&RoomCipher.IsHex(path[1],64)&&
                    RoomCipher.IsHex(audio[0],64)&&RoomCipher.IsHex(audio[1],64))
                    return new(path[0],new(RoomService.DefaultOrigin,path[0],audio[0],Convert.FromHexString(audio[1])),path[1]);
                throw new ArgumentException("接管邀请不完整，请从网页版重新打开软件");
            }
        }

        value=LobbyClient.Normalize(value);
        if(LobbyClient.PublicId(value) is {} id)return new(id,null,null);
        var invite=RoomInvite.Parse(value);
        if(invite.Origin!=RoomService.DefaultOrigin)
            throw new ArgumentException("请使用当前版本对应网站的房间邀请");
        return new(invite.RoomId,invite,null);
    }
}
