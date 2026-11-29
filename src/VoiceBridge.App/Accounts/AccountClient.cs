using System.IO;
using System.Net.Http;
using System.Net.Http.Json;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using VoiceBridge.App.Room;
using VoiceBridge.Core;
namespace VoiceBridge.App.Accounts;

public sealed record AccountProfile(string Id,string Nickname,string? AvatarUrl,string ShortId);
public sealed record AccountSession(string Token,long Expires,AccountProfile User);
public sealed class AccountClient
{
 public static AccountClient Current {get;}=new();
 private readonly HttpClient? injectedClient;
 private readonly string origin;
 private HttpClient Http=>injectedClient??ConnectionRoute.For(origin);
 private readonly string file;
 private readonly SemaphoreSlim gate=new(1);
 private long identityRevision;
 public AccountSession? Session {get;private set;}
 public AccountProfile? User=>Session?.User;
 public string? Bearer=>Session?.Token;
 public string Origin=>origin;
 public bool RestoreUnavailable{get;private set;}
 public event Action? Changed;
 public AccountClient():this(AppRelease.RoamingPath("account.bin"),null){}
 internal AccountClient(string storageFile,HttpClient? client){file=storageFile;injectedClient=client;origin=client?.BaseAddress?.GetLeftPart(UriPartial.Authority)??RoomService.DefaultOrigin;try{if(File.Exists(file)&&new FileInfo(file).Length<32768)Session=JsonSerializer.Deserialize<AccountSession>(UserSecret.Unprotect(File.ReadAllBytes(file)),RoomCipher.JsonOptions);}catch{Session=null;}}
 private void Save(){try{Directory.CreateDirectory(Path.GetDirectoryName(file)!);var temp=file+".tmp";if(Session is null){File.Delete(file);File.Delete(temp);}else{File.WriteAllBytes(temp,UserSecret.Protect(JsonSerializer.SerializeToUtf8Bytes(Session,RoomCipher.JsonOptions)));File.Move(temp,file,true);}}catch(IOException){}catch(UnauthorizedAccessException){}Changed?.Invoke();}
 public async Task<JsonElement> RequestAsync(string route,object? body=null,HttpMethod? method=null,bool authenticated=true)
 {
  using var request=NewRequest(method??HttpMethod.Post,route);
  if(authenticated&&Bearer is {} token)request.Headers.Authorization=new("Bearer",token);
  if(method!=HttpMethod.Get)request.Content=JsonContent.Create(body??new{},options:RoomCipher.JsonOptions);
  using var response=await Http.SendAsync(request);
  JsonDocument result;
  try{result=JsonDocument.Parse(await response.Content.ReadAsStringAsync());}
  catch(JsonException){throw new InvalidOperationException($"账号服务暂时不可用（HTTP {(int)response.StatusCode}）。");}
  using var json=result;
  if(!response.IsSuccessStatusCode)throw new InvalidOperationException(json.RootElement.TryGetProperty("error",out var error)?error.GetString():"账号服务暂时不可用");
  return json.RootElement.Clone();
 }
 private HttpRequestMessage NewRequest(HttpMethod method,string route)
 {
  var request=new HttpRequestMessage(method,origin+route);
  request.Headers.Add("X-VoiceBridge-Client","desktop");
  return request;
 }
 public async Task<bool> RestoreAsync()
 {
  RestoreUnavailable=false;if(Session is null)return false;await gate.WaitAsync();try{if(Session is not {} current)return false;long revision=Volatile.Read(ref identityRevision);using var request=NewRequest(HttpMethod.Post,"/api/auth/refresh");request.Content=JsonContent.Create(new{});request.Headers.Authorization=new("Bearer",current.Token);using var response=await Http.SendAsync(request);if(revision!=Volatile.Read(ref identityRevision)||Session?.Token!=current.Token)return Session is not null;if(response.StatusCode==System.Net.HttpStatusCode.Unauthorized){Interlocked.Increment(ref identityRevision);Session=null;Save();return false;}response.EnsureSuccessStatusCode();var restored=await response.Content.ReadFromJsonAsync<AccountSession>(RoomCipher.JsonOptions);if(revision!=Volatile.Read(ref identityRevision)||Session?.Token!=current.Token)return Session is not null;if(restored is null)return false;Session=restored;Save();return true;}catch(Exception ex) when(ex is HttpRequestException or OperationCanceledException or JsonException){RestoreUnavailable=Session is not null;return false;}finally{gate.Release();}
 }
 public async Task SignInAsync(string address,string password){long revision=Interlocked.Increment(ref identityRevision);var data=await RequestAsync("/api/auth/login",new{address,password},authenticated:false);if(revision!=Volatile.Read(ref identityRevision))return;Session=data.Deserialize<AccountSession>(RoomCipher.JsonOptions);Save();}
 public async Task<string> VerifyAsync(string address,string code,string purpose){var data=await RequestAsync("/api/auth/verify",new{address,code,purpose},authenticated:false);return data.GetProperty("verificationToken").GetString()!;}
 public async Task RegisterAsync(string verificationToken,string password,string nickname){long revision=Interlocked.Increment(ref identityRevision);var data=await RequestAsync("/api/auth/register",new{verificationToken,password,nickname},authenticated:false);if(revision!=Volatile.Read(ref identityRevision))return;Session=data.Deserialize<AccountSession>(RoomCipher.JsonOptions);Save();}
 public async Task UpdateProfileAsync(string nickname){var selected=Session;long revision=Interlocked.Increment(ref identityRevision);var data=await RequestAsync("/api/me",new{nickname},HttpMethod.Patch);if(Session is {} current&&current.Token==selected?.Token&&revision==Volatile.Read(ref identityRevision)){Session=current with{User=data.GetProperty("user").Deserialize<AccountProfile>(RoomCipher.JsonOptions)!};Save();}}
 public async Task UploadAvatarAsync(byte[] png){var selected=Session;long revision=Interlocked.Increment(ref identityRevision);var data=await RequestAsync("/api/me/avatar",new{png=Convert.ToBase64String(png)});if(Session is {} current&&current.Token==selected?.Token&&revision==Volatile.Read(ref identityRevision)){Session=current with{User=data.GetProperty("user").Deserialize<AccountProfile>(RoomCipher.JsonOptions)!};Save();}}
 public async Task LogoutAsync(){var selected=Session;Interlocked.Increment(ref identityRevision);Session=null;Save();if(selected is null)return;try{using var request=NewRequest(HttpMethod.Post,"/api/auth/logout");request.Content=JsonContent.Create(new{});request.Headers.Authorization=new("Bearer",selected.Token);using var response=await Http.SendAsync(request);response.EnsureSuccessStatusCode();}catch(HttpRequestException){}catch(TaskCanceledException){}}
 public async Task<string> DesktopTicketAsync(RoomClient room){var result=await RequestAsync("/api/auth/desktop-ticket",new{roomId=room.Invite.RoomId,memberId=room.MemberId});return result.GetProperty("ticket").GetString()!;}
}
// Current-user Windows DPAPI; no plaintext password or reusable credential in preferences.json.
internal static class UserSecret
{
 [StructLayout(LayoutKind.Sequential)]private struct Blob{public int Length;public IntPtr Data;}
 [DllImport("crypt32.dll",SetLastError=true,CharSet=CharSet.Unicode)]private static extern bool CryptProtectData(ref Blob input,string? description,IntPtr entropy,IntPtr reserved,IntPtr prompt,int flags,out Blob output);
 [DllImport("crypt32.dll",SetLastError=true,CharSet=CharSet.Unicode)]private static extern bool CryptUnprotectData(ref Blob input,IntPtr description,IntPtr entropy,IntPtr reserved,IntPtr prompt,int flags,out Blob output);
 [DllImport("kernel32.dll")]private static extern IntPtr LocalFree(IntPtr pointer);
 public static byte[] Protect(byte[] bytes)=>Transform(bytes,true);
 public static byte[] Unprotect(byte[] bytes)=>Transform(bytes,false);
 private static byte[] Transform(byte[] bytes,bool protect){var input=new Blob{Length=bytes.Length,Data=Marshal.AllocHGlobal(bytes.Length)};try{Marshal.Copy(bytes,0,input.Data,bytes.Length);Blob output;bool ok=protect?CryptProtectData(ref input,"VoiceBridge session",IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,1,out output):CryptUnprotectData(ref input,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,1,out output);if(!ok)throw new CryptographicException(Marshal.GetLastWin32Error());try{var result=new byte[output.Length];Marshal.Copy(output.Data,result,0,result.Length);return result;}finally{LocalFree(output.Data);}}finally{Marshal.FreeHGlobal(input.Data);}}
}
