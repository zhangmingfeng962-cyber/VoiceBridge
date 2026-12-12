using System.IO;
using System.Security.Cryptography;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using VoiceBridge.App.Room;
using VoiceBridge.Core;

namespace VoiceBridge.App;

public partial class MainWindow
{
    private sealed class AttachmentDraft(string name,int length,Func<CancellationToken,Task<byte[]>> read)
    {
        public string Id {get;}=Guid.NewGuid().ToString("N");
        public string Name {get;}=name;
        public int Length {get;}=length;
        public Func<CancellationToken,Task<byte[]>> Read {get;}=read;
        public RoomAttachment? Uploaded {get;set;}
    }

    private AttachmentDraft? attachmentDraft;
    private CancellationTokenSource? attachmentTransfer;
    private bool nativeScreenActive, nativeCameraActive;

    private void PrepareChatComposer()
    {
        foreach (string emoji in new[]{"😀","😂","🥹","😍","👍","👏","🎉","❤️","👌","😎","🎮","🎵","👀","🔥","🫡","💤","🤣","😭","🤔","😅","🙌","🙏","✨","⭐","🎧","🎤","💯","🍿","☕","🎬","🫶","🚀"})
        {
            var button=new Button {Content=emoji,Width=34,MinHeight=34,Margin=new Thickness(2),Padding=new Thickness(0),FontSize=16};
            button.Click+=(_,_)=>{
                ChatInput.SelectedText=emoji;
                ChatInput.CaretIndex=ChatInput.SelectionStart+ChatInput.SelectionLength;
                EmojiPopup.IsOpen=false;
                ChatInput.Focus();
            };
            EmojiChoices.Children.Add(button);
        }
    }

    private void ToggleEmoji_Click(object sender,RoutedEventArgs e)=>EmojiPopup.IsOpen=!EmojiPopup.IsOpen;

    private void ChooseChatAttachment_Click(object sender,RoutedEventArgs e)
    {
        if(room?.AttachmentsAvailable!=true||attachmentTransfer is not null)return;
        var dialog=new OpenFileDialog {Title="选择房间附件",Filter="所有文件|*.*"};
        if(dialog.ShowDialog(this)!=true)return;
        try
        {
            var file=new FileInfo(dialog.FileName);
            if(file.Length is < 1 or > RoomCipher.MaxAttachmentBytes)throw new InvalidDataException("请选择不超过 25 MiB 的非空文件");
            attachmentDraft=new(RoomAttachment.SafeName(file.Name),(int)file.Length,token=>ReadDraftFileAsync(file.FullName,token));
            ChatNotice.Text=attachmentDraft.Name+" · 已选文件";
            RefreshChat(room);
        }
        catch(Exception ex)when(ex is IOException or UnauthorizedAccessException){ChatNotice.Text=ex.Message;}
    }

    private static async Task<byte[]> ReadDraftFileAsync(string path,CancellationToken token)
    {
        await using var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
        if(stream.Length is < 1 or > RoomCipher.MaxAttachmentBytes)throw new InvalidDataException("请选择不超过 25 MiB 的非空文件");
        var bytes=new byte[stream.Length];
        await stream.ReadExactlyAsync(bytes,token);
        return bytes;
    }

    private bool TryPasteAttachment()
    {
        if(room?.AttachmentsAvailable!=true||attachmentTransfer is not null||!ChatFileButton.IsEnabled)return false;
        try
        {
            if(Clipboard.ContainsFileDropList()&&Clipboard.GetFileDropList() is {Count:1} files&&files[0] is {} path)
            {
                var file=new FileInfo(path);
                if(file.Length is < 1 or > RoomCipher.MaxAttachmentBytes)throw new InvalidDataException("请选择不超过 25 MiB 的非空文件");
                attachmentDraft=new(RoomAttachment.SafeName(file.Name),(int)file.Length,token=>ReadDraftFileAsync(path,token));
            }
            else if(Clipboard.ContainsImage()&&Clipboard.GetImage() is {} picture)
            {
                var encoder=new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(picture));
                using var stream=new MemoryStream();
                encoder.Save(stream);
                if(stream.Length>RoomCipher.MaxAttachmentBytes)throw new InvalidDataException("图片超过 25 MiB");
                var bytes=stream.ToArray();
                attachmentDraft=new("剪贴板图片.png",bytes.Length,_=>Task.FromResult(bytes));
            }
            else return false;
            ChatNotice.Text=attachmentDraft.Name+" · 已选文件";
            RefreshChat(room);
        }
        catch(Exception ex)when(ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.ExternalException){ChatNotice.Text=ex.Message;}
        return true;
    }

    private async Task SendDraftAttachmentAsync(RoomClient client)
    {
        if(attachmentDraft is not {} draft||attachmentTransfer is not null||!client.AttachmentsAvailable)return;
        using var cancel=new CancellationTokenSource();
        attachmentTransfer=cancel;
        RefreshChat(client);
        try
        {
            if(draft.Uploaded is null)
            {
                ChatNotice.Text="正在读取并加密附件…";
                byte[] bytes=await draft.Read(cancel.Token);
                if(bytes.Length!=draft.Length)throw new InvalidDataException("文件大小已变更，请重新选择");
                var attachment=new RoomAttachment(draft.Id,draft.Name,bytes.Length,RoomAttachment.IsImage(bytes));
                await client.UploadAttachmentAsync(attachment,bytes,new Progress<int>(percent=>{
                    if(ReferenceEquals(attachmentTransfer,cancel))ChatNotice.Text=percent==100?"服务器正在接收附件…":$"上传 {percent}%";
                }),cancel.Token);
                draft.Uploaded=attachment;
            }
            if(ReferenceEquals(draft,attachmentDraft))
                ChatNotice.Text=client.SendAttachment(draft.Uploaded)?"正在发送附件消息…":"连接恢复后可以重试发送附件";
        }
        catch(OperationCanceledException){if(ReferenceEquals(draft,attachmentDraft))ChatNotice.Text="附件上传已中断，可以重试";}
        catch(Exception ex)when(ex is IOException or InvalidOperationException or System.Net.Http.HttpRequestException or CryptographicException or UnauthorizedAccessException)
        {if(ReferenceEquals(draft,attachmentDraft))ChatNotice.Text=ex.Message;}
        finally
        {
            if(ReferenceEquals(attachmentTransfer,cancel))attachmentTransfer=null;
            if(ReferenceEquals(client,room))RefreshChat(client);
        }
    }

    private async void CancelChatAttachment_Click(object sender,RoutedEventArgs e)
    {
        if(attachmentDraft is not {} draft)return;
        var client=room;
        attachmentDraft=null;attachmentTransfer?.Cancel();
        ChatNotice.Text="附件已取消";
        if(client is not null){await client.CancelAttachmentAsync(draft.Id);if(ReferenceEquals(room,client))RefreshChat(client);}
    }

    private void ResetChatComposer()
    {
        attachmentDraft=null;
        attachmentTransfer?.Cancel();
        attachmentTransfer=null;
        EmojiPopup.IsOpen=false;
        nativeScreenActive=nativeCameraActive=false;
    }

    private async void SaveChatAttachment_Click(object sender,RoutedEventArgs e)
    {
        if(sender is not Button {DataContext:RoomChatLine {Attachment:{} attachment}} action||room is not {} client)return;
        var dialog=new SaveFileDialog{Title="保存房间附件",FileName=attachment.Name,AddExtension=false};
        if(dialog.ShowDialog(this)!=true)return;
        action.IsEnabled=false;
        try
        {
            byte[] bytes=await client.DownloadAttachmentAsync(attachment);
            await File.WriteAllBytesAsync(dialog.FileName,bytes);
            ChatNotice.Text="附件已保存";
        }
        catch(Exception ex)when(ex is IOException or InvalidOperationException or System.Net.Http.HttpRequestException or CryptographicException or UnauthorizedAccessException or OperationCanceledException)
        {ChatNotice.Text=ex.Message;}
        finally{action.IsEnabled=true;}
    }

    private async void PreviewChatAttachment_Click(object sender,RoutedEventArgs e)
    {
        if(sender is not Button {DataContext:RoomChatLine {Attachment:{} attachment}} action||room is not {} client)return;
        action.IsEnabled=false;
        try
        {
            byte[] bytes=await client.DownloadAttachmentAsync(attachment);
            if(!RoomAttachment.IsImage(bytes))throw new InvalidDataException("该文件无法作为图片预览");
            using var stream=new MemoryStream(bytes);
            var image=new System.Windows.Controls.Image {Stretch=Stretch.Uniform,Margin=new Thickness(12)};
            var preview=new Window {Owner=this,Title=attachment.Name,Content=image,Width=620,Height=470,Background=new SolidColorBrush(Color.FromRgb(17,21,28)),WindowStartupLocation=WindowStartupLocation.CenterOwner};
            DispatcherTimer? animation=null;
            if(SystemParameters.ClientAreaAnimation&&(bytes.AsSpan().StartsWith("GIF87a"u8)||bytes.AsSpan().StartsWith("GIF89a"u8)))
            {
                int width=bytes[6]|bytes[7]<<8,height=bytes[8]|bytes[9]<<8;
                if(width*(long)height>4_000_000)throw new InvalidDataException("图片尺寸过大，可以下载查看");
                var frames=new GifBitmapDecoder(stream,BitmapCreateOptions.DelayCreation,BitmapCacheOption.OnDemand).Frames;
                image.Source=frames[0];
                if(frames.Count>1&&frames.Count<=200)
                {
                    int frame=0;
                    animation=new DispatcherTimer {Interval=TimeSpan.FromMilliseconds(100)};
                    animation.Tick+=(_,_)=>image.Source=frames[++frame%frames.Count];
                    animation.Start();
                }
            }
            else
            {
                var bitmap=new BitmapImage();
                bitmap.BeginInit();bitmap.CacheOption=BitmapCacheOption.OnLoad;bitmap.DecodePixelWidth=620;bitmap.StreamSource=stream;bitmap.EndInit();
                image.Source=bitmap;
            }
            try{preview.ShowDialog();}finally{animation?.Stop();}
        }
        catch(Exception ex)when(ex is IOException or InvalidOperationException or System.Net.Http.HttpRequestException or CryptographicException or NotSupportedException or ArgumentException or OperationCanceledException)
        {ChatNotice.Text="预览失败，可以下载原文件。"+ex.Message;}
        finally{action.IsEnabled=true;}
    }
}
