using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace VoiceBridge.App.Room;

public sealed record RoomChatLine(long Sequence, string Name, string Time, string Text);

public sealed partial class RoomClient
{
    private sealed record OutgoingMessage(string Id, string Text, long SentAt);
    private readonly object chatGate = new();
    private readonly SortedDictionary<long, RoomChatLine> chatMessages = [];
    private volatile bool chatSupported;
    private OutgoingMessage? pendingChat;
    private string chatError = "";
    public bool ChatAvailable => Connected && chatSupported;

    public (RoomChatLine[] Lines, string Notice, string? FailedText, bool Sending) GetChat()
    {
        lock (chatGate)
        {
            if (ChatAvailable && pendingChat is {} waiting && Environment.TickCount64 - waiting.SentAt >= 8000 && chatError.Length == 0)
                chatError = "消息尚未确认，可以重试";
            string notice = !Connected ? "正在重连，恢复后可以继续发消息" : !chatSupported ? "当前服务未启用房间消息" : chatError;
            return (chatMessages.Values.ToArray(), notice, chatError.Length > 0 ? pendingChat?.Text : null, pendingChat is not null && chatError.Length == 0);
        }
    }

    public bool SendChat(string text)
    {
        text = text.Trim();
        if (!ChatAvailable || cipher is null || text.Length == 0 || text.EnumerateRunes().Count() > 500) return false;
        lock (chatGate)
        {
            if (pendingChat is not null && chatError.Length == 0) return false;
            string id = pendingChat?.Text == text ? pendingChat.Id : Guid.NewGuid().ToString("N");
            pendingChat = new(id, text, Environment.TickCount64);
            chatError = "";
            Queue(cipher.SealChat(MemberId, id, text));
            return true;
        }
    }

    private void SyncChat()
    {
        if (!ChatAvailable || cipher is null) return;
        lock (chatGate)
        {
            Queue(new { type = "chat:sync", after = chatMessages.Count == 0 ? 0 : chatMessages.Last().Key });
            if (pendingChat is {} pending && chatError.Length == 0)
            {
                pendingChat = pending with { SentAt = Environment.TickCount64 };
                Queue(cipher.SealChat(MemberId, pending.Id, pending.Text));
            }
        }
    }

    private void ReadChat(JsonElement message)
    {
        if (cipher is null) return;
        try
        {
            long sequence = message.GetProperty("sequence").GetInt64();
            if (sequence <= 0) return;
            string sender = message.GetProperty("memberId").GetString()!, id = message.GetProperty("id").GetString()!;
            string text = cipher.OpenChat(sender, id, message.GetProperty("iv").GetString()!, message.GetProperty("data").GetString()!);
            if (string.IsNullOrWhiteSpace(text) || text.EnumerateRunes().Count() > 500) return;
            string name = sender == MemberId ? "你" : message.GetProperty("name").GetString() ?? "朋友";
            string time = DateTimeOffset.FromUnixTimeMilliseconds(message.GetProperty("at").GetInt64()).ToLocalTime().ToString("HH:mm");
            lock (chatGate)
            {
                chatMessages.TryAdd(sequence, new(sequence, name, time, text));
                if (chatMessages.Count > 100) chatMessages.Remove(chatMessages.First().Key);
                if (pendingChat is {} pending && id == pending.Id && text == pending.Text) { pendingChat = null; chatError = ""; }
            }
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException or ArgumentException or InvalidDataException or InvalidOperationException or KeyNotFoundException) { }
    }

    private void RejectChat(JsonElement message)
    {
        lock (chatGate)
            if (pendingChat is {} pending && message.TryGetProperty("id", out var id) && id.GetString() == pending.Id)
                chatError = message.GetProperty("error").GetString() ?? "消息发送失败，可以重试";
    }
}
