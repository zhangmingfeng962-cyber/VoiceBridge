using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using VoiceBridge.App.Room;
using PreviewImage = System.Windows.Controls.Image;

namespace VoiceBridge.App;

public partial class MainWindow
{
    private sealed record ChatImageFrames(BitmapSource[] Frames, TimeSpan[] Delays);

    private readonly HashSet<ContentControl> chatImageHosts = [];
    private readonly Dictionary<string, ChatImageFrames?> chatImages = [];
    private readonly Dictionary<string, CancellationTokenSource> chatImageLoads = [];
    private (string Id, byte[] Bytes)? lastSentChatImage;
    private bool chatImagePassScheduled;
    private bool chatImagesConnected;

    private void ChatImage_Loaded(object sender, RoutedEventArgs e)
    {
        if (sender is not ContentControl { DataContext: RoomChatLine { Attachment: { Image: true } attachment } } host)
            return;
        chatImageHosts.Add(host);
        if (chatImages.TryGetValue(attachment.Id, out var cached) && cached is not null)
            ShowChatImage(host, attachment, cached);
        else
            SetChatImageStatus(host, chatImages.ContainsKey(attachment.Id)
                ? "图片无法显示，可以下载原文件" : "正在加载图片…");
        ScheduleChatImagePass();
    }

    private void ChatImage_Unloaded(object sender, RoutedEventArgs e)
    {
        if (sender is not ContentControl host) return;
        chatImageHosts.Remove(host);
        if (host.Content is PreviewImage image) StopChatImageAnimation(image);
    }

    private void ChatScroll_Changed(object sender, ScrollChangedEventArgs e) => ScheduleChatImagePass();

    private void ChatScroll_VisibilityChanged(object sender, DependencyPropertyChangedEventArgs e) =>
        ScheduleChatImagePass();

    private void ScheduleChatImagePass()
    {
        if (chatImagePassScheduled) return;
        chatImagePassScheduled = true;
        Dispatcher.BeginInvoke(() =>
        {
            chatImagePassScheduled = false;
            RefreshChatImages();
        }, DispatcherPriority.Loaded);
    }

    private void RefreshChatImages()
    {
        if (room is not { } client || ChatScroll is null) return;
        bool bottom = ChatScroll.ScrollableHeight - ChatScroll.VerticalOffset < 36;
        bool expanded = false;
        foreach (var host in chatImageHosts.ToArray())
        {
            if (host.DataContext is not RoomChatLine { Attachment: { } attachment }) continue;
            if (!ChatScroll.IsVisible || !host.IsVisible || !ChatScroll.IsAncestorOf(host))
            {
                if (host.Content is PreviewImage hidden) StopChatImageAnimation(hidden);
                continue;
            }

            var bounds = host.TransformToAncestor(ChatScroll).TransformBounds(new Rect(host.RenderSize));
            bool visible = bounds.Bottom > 0 && bounds.Top < ChatScroll.ViewportHeight;
            if (chatImages.TryGetValue(attachment.Id, out var cached))
            {
                if (cached is null)
                    SetChatImageStatus(host, "图片无法显示，可以下载原文件");
                else
                {
                    expanded |= host.Content is not PreviewImage;
                    var image = ShowChatImage(host, attachment, cached);
                    if (visible && SystemParameters.ClientAreaAnimation && cached.Frames.Length > 1)
                        StartChatImageAnimation(image, cached);
                    else
                        StopChatImageAnimation(image);
                }
                continue;
            }

            if (chatImagesConnected && chatImageLoads.Count < 2 && !chatImageLoads.ContainsKey(attachment.Id) &&
                bounds.Bottom > -96 && bounds.Top < ChatScroll.ViewportHeight + 96)
                _ = LoadChatImageAsync(client, attachment);
        }
        if (bottom && expanded) Dispatcher.BeginInvoke(ChatScroll.ScrollToEnd, DispatcherPriority.Loaded);
    }

    private async Task LoadChatImageAsync(RoomClient client, RoomAttachment attachment)
    {
        using var cancel = new CancellationTokenSource();
        chatImageLoads.Add(attachment.Id, cancel);
        try
        {
            byte[] bytes;
            if (lastSentChatImage is { } sent && sent.Id == attachment.Id)
            {
                bytes = sent.Bytes;
                lastSentChatImage = null;
            }
            else
                bytes = await client.DownloadAttachmentAsync(attachment, cancel.Token);

            bool animate = SystemParameters.ClientAreaAnimation;
            var preview = await Task.Run(() => DecodeChatImage(bytes, animate), cancel.Token);
            if (ReferenceEquals(room, client) && !cancel.IsCancellationRequested)
                chatImages[attachment.Id] = preview;
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
        catch (Exception ex) when (ex is IOException or InvalidOperationException or HttpRequestException or
            CryptographicException or NotSupportedException or ArgumentException or FormatException or
            OperationCanceledException or System.Runtime.InteropServices.ExternalException)
        {
            if (ReferenceEquals(room, client) && !cancel.IsCancellationRequested)
                chatImages[attachment.Id] = null;
        }
        finally
        {
            if (chatImageLoads.TryGetValue(attachment.Id, out var active) && ReferenceEquals(active, cancel))
                chatImageLoads.Remove(attachment.Id);
            ScheduleChatImagePass();
        }
    }

    private static PreviewImage ShowChatImage(ContentControl host, RoomAttachment attachment, ChatImageFrames preview)
    {
        if (host.Content is PreviewImage current) return current;
        var image = new PreviewImage
        {
            Source = preview.Frames[0],
            MaxHeight = 175,
            MaxWidth = 320,
            Stretch = Stretch.Uniform,
            StretchDirection = StretchDirection.DownOnly,
            HorizontalAlignment = System.Windows.HorizontalAlignment.Left,
            Margin = new Thickness(0, 0, 0, 4)
        };
        AutomationProperties.SetName(image, attachment.Name);
        host.Content = image;
        return image;
    }

    private static void SetChatImageStatus(ContentControl host, string status)
    {
        if (host.Content is TextBlock label)
        {
            if (label.Text != status) label.Text = status;
            return;
        }
        host.Content = new TextBlock { Text = status, FontSize = 12, Opacity = .8, TextWrapping = TextWrapping.Wrap };
    }

    private static void StartChatImageAnimation(PreviewImage image, ChatImageFrames preview)
    {
        if (image.Tag is true) return;
        var animation = new ObjectAnimationUsingKeyFrames { RepeatBehavior = RepeatBehavior.Forever };
        TimeSpan when = TimeSpan.Zero;
        for (int index = 0; index < preview.Frames.Length; index++)
        {
            animation.KeyFrames.Add(new DiscreteObjectKeyFrame(preview.Frames[index], KeyTime.FromTimeSpan(when)));
            when += preview.Delays[index];
        }
        animation.Duration = new Duration(when);
        image.BeginAnimation(PreviewImage.SourceProperty, animation);
        image.Tag = true;
    }

    private static void StopChatImageAnimation(PreviewImage image)
    {
        if (image.Tag is not true) return;
        image.BeginAnimation(PreviewImage.SourceProperty, null);
        image.Tag = null;
    }

    private static ChatImageFrames DecodeChatImage(byte[] bytes, bool animate)
    {
        if (!RoomAttachment.IsImage(bytes)) throw new InvalidDataException("图片格式无法显示");
        using var stream = new MemoryStream(bytes, writable: false);
        var decoder = BitmapDecoder.Create(stream, BitmapCreateOptions.DelayCreation, BitmapCacheOption.OnDemand);
        var first = decoder.Frames[0];
        int width = first.PixelWidth, height = first.PixelHeight;
        long pixels = width * (long)height;
        if (width <= 0 || height <= 0 || pixels > 36_000_000) throw new InvalidDataException("图片尺寸超出预览范围");

        if (animate && decoder is GifBitmapDecoder && decoder.Frames.Count is > 1 and <= 200 &&
            pixels * decoder.Frames.Count <= 8_000_000 &&
            decoder.Frames.All(frame => frame.PixelWidth == width && frame.PixelHeight == height))
        {
            var frames = new BitmapSource[decoder.Frames.Count];
            var delays = new TimeSpan[frames.Length];
            for (int index = 0; index < frames.Length; index++)
            {
                var frame = decoder.Frames[index];
                var snapshot = new WriteableBitmap(frame);
                snapshot.Freeze();
                frames[index] = snapshot;
                delays[index] = TimeSpan.FromMilliseconds(frame.Metadata is BitmapMetadata metadata &&
                    metadata.ContainsQuery("/grctlext/Delay") && metadata.GetQuery("/grctlext/Delay") is ushort delay
                        ? Math.Clamp(delay * 10, 40, 10000) : 100);
            }
            return new ChatImageFrames(frames, delays);
        }

        const int maximumPreviewEdge = 640;
        using var source = new MemoryStream(bytes, writable: false);
        var bitmap = new BitmapImage();
        bitmap.BeginInit();
        bitmap.CacheOption = BitmapCacheOption.OnLoad;
        if (width > maximumPreviewEdge && width >= height) bitmap.DecodePixelWidth = maximumPreviewEdge;
        if (height > maximumPreviewEdge && height > width) bitmap.DecodePixelHeight = maximumPreviewEdge;
        bitmap.StreamSource = source;
        bitmap.EndInit();
        bitmap.Freeze();
        return new ChatImageFrames([bitmap], []);
    }

    private void SetChatImageConnection(bool connected)
    {
        if (chatImagesConnected == connected) return;
        chatImagesConnected = connected;
        if (!connected) return;
        foreach (string id in chatImages.Where(entry => entry.Value is null).Select(entry => entry.Key).ToArray())
            chatImages.Remove(id);
        ScheduleChatImagePass();
    }

    private void RetainChatImages(RoomChatLine[] lines)
    {
        var currentImages = lines.Where(line => line.CanPreview).Select(line => line.Attachment!.Id).ToHashSet();
        foreach (string id in chatImages.Keys.Where(id => !currentImages.Contains(id)).ToArray()) chatImages.Remove(id);
        foreach (var load in chatImageLoads.Where(load => !currentImages.Contains(load.Key)).ToArray()) load.Value.Cancel();
    }

    private void ClearChatImages()
    {
        chatImagesConnected = false;
        foreach (var load in chatImageLoads.Values) load.Cancel();
        chatImageLoads.Clear();
        chatImages.Clear();
        lastSentChatImage = null;
        foreach (var host in chatImageHosts)
            if (host.Content is PreviewImage image) StopChatImageAnimation(image);
    }
}
