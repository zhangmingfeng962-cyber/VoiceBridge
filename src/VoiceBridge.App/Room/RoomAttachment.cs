using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using VoiceBridge.Core;

namespace VoiceBridge.App.Room;

public sealed record RoomAttachment(string Id, string Name, int Size, bool Image)
{
    public string Caption => $"{Name} · {(Size >= 1024 * 1024 ? $"{Size / (1024d * 1024):0.#} MiB" : $"{Math.Ceiling(Size / 1024d):0} KiB")}";

    public static string SafeName(string value)
    {
        var name = string.Concat(value.Take(128).Select(ch => char.IsControl(ch) || "\\/:*?\"<>|".Contains(ch) ? '_' : ch)).Trim();
        return string.IsNullOrWhiteSpace(name) ? "附件" : name;
    }

    public static RoomAttachment Parse(string id, string metadata)
    {
        if(!RoomCipher.IsHex(id,32))throw new InvalidDataException("附件编号无效");
        using var document=JsonDocument.Parse(metadata);
        var value=document.RootElement;
        int size=value.GetProperty("size").GetInt32();
        if(size is < 1 or > RoomCipher.MaxAttachmentBytes)throw new InvalidDataException("附件大小无效");
        return new(id,SafeName(value.GetProperty("name").GetString()??"附件"),size,
            value.TryGetProperty("image",out var image)&&image.ValueKind==JsonValueKind.True);
    }

    public static bool IsImage(ReadOnlySpan<byte> bytes) =>
        bytes.StartsWith(new byte[]{137,80,78,71,13,10,26,10}) ||
        bytes.StartsWith(new byte[]{255,216,255}) ||
        bytes.StartsWith("GIF87a"u8) || bytes.StartsWith("GIF89a"u8) ||
        bytes.Length>=12 && bytes.StartsWith("RIFF"u8) && bytes.Slice(8,4).SequenceEqual("WEBP"u8);
}

public sealed partial class RoomClient
{
    public async Task UploadAttachmentAsync(RoomAttachment attachment, byte[] bytes, IProgress<int> progress, CancellationToken cancel)
    {
        if(!AttachmentsAvailable||cipher is null)throw new InvalidOperationException("当前连接暂不能发送附件");
        using var linked=CancellationTokenSource.CreateLinkedTokenSource(stop.Token,cancel);
        var encrypted=await Task.Run(()=>cipher.EncryptAttachment(attachment.Id,bytes),linked.Token);
        using var request=AttachmentRequest(HttpMethod.Put,attachment.Id);
        request.Content=new UploadContent(encrypted,progress);
        using var response=await ConnectionRoute.ForTransfer(Invite.Origin).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,linked.Token);
        await RoomRequestException.CheckAsync(response,"附件上传失败，可以重试",linked.Token);
    }

    public async Task<byte[]> DownloadAttachmentAsync(RoomAttachment attachment, CancellationToken cancel = default)
    {
        if(!AttachmentsAvailable||cipher is null)throw new InvalidOperationException("当前连接暂不能获取附件");
        using var linked=CancellationTokenSource.CreateLinkedTokenSource(stop.Token,cancel);
        linked.CancelAfter(TimeSpan.FromMinutes(20));
        using var request=AttachmentRequest(HttpMethod.Get,attachment.Id);
        using var response=await ConnectionRoute.ForTransfer(Invite.Origin).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,linked.Token);
        if(response.StatusCode==HttpStatusCode.NotFound)throw new InvalidDataException("该附件已清理");
        await RoomRequestException.CheckAsync(response,"当前无法获取附件",linked.Token);
        int length=attachment.Size+RoomCipher.AttachmentOverhead;
        if(response.Content.Headers.ContentLength!=length)throw new InvalidDataException("附件大小不匹配");
        byte[] packet=new byte[length];
        await using var stream=await response.Content.ReadAsStreamAsync(linked.Token);
        await stream.ReadExactlyAsync(packet,linked.Token);
        return await Task.Run(()=>cipher.DecryptAttachment(attachment.Id,packet),linked.Token);
    }

    public async Task CancelAttachmentAsync(string id)
    {
        lock(chatGate)
        {
            if(pendingChat?.AttachmentId==id){pendingChat=null;chatError="";}
        }
        if(!Connected)return;
        using var request=AttachmentRequest(HttpMethod.Delete,id);
        try{using var response=await ConnectionRoute.For(Invite.Origin).SendAsync(request,stop.Token);}
        catch(Exception ex) when(ex is HttpRequestException or OperationCanceledException){}
    }

    private HttpRequestMessage AttachmentRequest(HttpMethod method,string id)
    {
        if(!RoomCipher.IsHex(id,32))throw new InvalidDataException("附件编号无效");
        string bearer=authorization(Invite.Origin)??throw new InvalidOperationException("请先登录");
        var request=new HttpRequestMessage(method,$"{Invite.Origin}/api/rooms/{Invite.RoomId}/attachments/{id}");
        request.Headers.Authorization=new("Bearer",bearer);
        return request;
    }

    private sealed class UploadContent : HttpContent
    {
        private readonly byte[] bytes;
        private readonly IProgress<int> progress;
        public UploadContent(byte[] bytes,IProgress<int> progress)
        {
            this.bytes=bytes;
            this.progress=progress;
            Headers.ContentType=new MediaTypeHeaderValue("application/octet-stream");
        }
        protected override bool TryComputeLength(out long length) {length=bytes.Length;return true;}
        protected override Task SerializeToStreamAsync(Stream stream,TransportContext? context) =>
            SerializeToStreamAsync(stream,context,CancellationToken.None);
        protected override async Task SerializeToStreamAsync(Stream stream,TransportContext? context,CancellationToken cancellationToken)
        {
            int last=-1;
            for(int offset=0;offset<bytes.Length;)
            {
                int count=Math.Min(65536,bytes.Length-offset);
                await stream.WriteAsync(bytes.AsMemory(offset,count),cancellationToken);
                offset+=count;
                int percent=(int)(offset*100L/bytes.Length);
                if(percent!=last){last=percent;progress.Report(percent);}
            }
        }
    }
}
