using System.Text;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using VoiceBridge.Core;
using VoiceBridge.App.Room;
namespace VoiceBridge.App.Accounts;

public sealed class AccountWindow:Window
{
 private readonly AccountClient account;private readonly StackPanel fields=new(){Margin=new Thickness(32,20,32,28)};
 private readonly Border card=new(){MaxWidth=400,Margin=new Thickness(18,24,18,24),CornerRadius=new CornerRadius(25)};
 private readonly ScaleTransform hoverScale=new(1,1);
 private static readonly Brush LabelBrush = new SolidColorBrush(Color.FromRgb(245,245,242));
 private readonly TextBlock heading=new(){FontSize=24,FontWeight=FontWeights.SemiBold,Foreground=LabelBrush},notice=new(){Foreground=new SolidColorBrush(Color.FromRgb(221,185,117)),Margin=new Thickness(0,16,0,12)};
 private readonly TextBox email=new(){MaxLength=254},code=new(){MaxLength=6},nickname=new(){MaxLength=20},previewInvite=new(){MaxLength=128};
 private readonly PasswordField password=new("密码"),again=new("确认密码"),oldPassword=new("当前密码");
 private Image? preview;
 private string mode="login",step="email",ticket="";private byte[]? avatar;private bool busy,showConnection;private DateTime sendAfter;
 public AccountWindow(bool profile=false,AccountClient? accountClient=null)
 {
  account=accountClient??AccountClient.Current;System.Windows.Automation.AutomationProperties.SetName(email,"邮箱");System.Windows.Automation.AutomationProperties.SetName(code,"邮箱验证码");System.Windows.Automation.AutomationProperties.SetName(nickname,"昵称");Title=profile?"个人资料 · VoiceBridge":"登录 · VoiceBridge";Width=470;Height=740;MinWidth=400;MinHeight=540;WindowStartupLocation=WindowStartupLocation.CenterOwner;ResizeMode=ResizeMode.CanResize;
  Resources.MergedDictionaries.Add(new ResourceDictionary{Source=new Uri("/VoiceBridge;component/Accounts/LoginStyles.xaml",UriKind.Relative)});
  card.Child=fields;card.RenderTransform=hoverScale;card.RenderTransformOrigin=new Point(.5,.5);
  card.MouseEnter+=(_,_)=>AnimateLoginCard(true);card.MouseLeave+=(_,_)=>AnimateLoginCard(false);
  Content=new ScrollViewer{Content=card,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};WindowAppearance.Apply(this);
  if(profile&&account.User is not null)mode="profile";nickname.Text=account.User?.Nickname??AppRelease.Profiles().Read().Nickname;Build();
 }
 private void Label(string text)=>fields.Children.Add(new TextBlock{Text=text,Margin=new Thickness(0,16,0,6),FontSize=14,Foreground=LabelBrush});
 private Button Button(string text,Func<Task> action,bool primary=false,Panel? parent=null){var button=new Button{Content=text,Margin=new Thickness(0,12,0,0),HorizontalAlignment=HorizontalAlignment.Stretch};if(primary)button.Style=(Style)Application.Current.FindResource("Primary");button.Click+=async(_,_)=>{if(busy)return;busy=true;button.IsEnabled=false;notice.Text=text=="登录"?"正在连接 VoiceBridge…":"";try{await action();}catch(Exception ex){notice.Text=ConnectionRoute.Describe(ex,account.Origin,ConnectionRoute.Direct);if(text=="登录")button.Content="重试登录";}finally{busy=false;button.IsEnabled=true;}};(parent??fields).Children.Add(button);return button;}
 private void AnimateLoginCard(bool hover)
 {
  var scale=hover&&mode=="login"&&SystemParameters.ClientAreaAnimation?1.05:1d;
  var duration=TimeSpan.FromMilliseconds(mode=="login"&&SystemParameters.ClientAreaAnimation?400:0);
  var animation=new DoubleAnimation(scale,new Duration(duration)){EasingFunction=new SineEase{EasingMode=EasingMode.EaseInOut}};
  hoverScale.BeginAnimation(ScaleTransform.ScaleXProperty,animation);
  hoverScale.BeginAnimation(ScaleTransform.ScaleYProperty,animation);
 }
 private void AddLoginInput(FrameworkElement control,string icon)
 {
  var row=new DockPanel();
  var glyph=new TextBlock{Text=icon,FontSize=17,FontFamily=new FontFamily(icon=="@"?"Segoe UI":"Segoe MDL2 Assets"),Foreground=Brushes.White,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(12,0,4,0)};
  DockPanel.SetDock(glyph,Dock.Left);row.Children.Add(glyph);row.Children.Add(control);
  fields.Children.Add(new Border{Style=(Style)FindResource("VbLoginField"),Child=row});
 }
 private Button LoginAction(string text,Func<Task> action,Panel? parent=null,bool reset=false)
 {
  var button=Button(text,action,parent:parent);
  button.Style=(Style)FindResource("VbLoginAction");
  button.Tag=reset?"reset":null;
  return button;
 }
 private void Change(string next){mode=next;step="email";ticket="";password.Value=again.Value="";notice.Text="";Build();}
 private void Build()
 {
  fields.Children.Clear();
  var login=mode=="login";
  card.Background=login?new SolidColorBrush(Color.FromRgb(23,23,23)):Brushes.Transparent;
  heading.Text=mode=="profile"?"个人资料":mode=="register"?"创建你的账号":mode=="reset"?"找回密码":"登录";
  heading.HorizontalAlignment=login?HorizontalAlignment.Center:HorizontalAlignment.Left;
  heading.Margin=login?new Thickness(0,12,0,12):new Thickness(0);
  fields.Children.Add(heading);AnimateLoginCard(card.IsMouseOver);
  if(!login)fields.Children.Add(new TextBlock{Text=mode=="profile"?"头像和昵称随账号同步。":"先验证邮箱，再设置密码。",Foreground=new SolidColorBrush(Color.FromRgb(184,184,184)),FontSize=12,Margin=new Thickness(0,10,0,12)});
  if(login)email.Style=(Style)FindResource("VbLoginText");
  else email.ClearValue(StyleProperty);
  password.SetLoginAppearance(login,login?(Style)FindResource("VbLoginText"):null);
  if(mode=="profile"){
   AddAvatarPreview();Label("昵称");fields.Children.Add(nickname);Button("选择默认头像",ChoosePresetAsync);Button("上传头像",ChooseAvatarAsync);Button("保存资料",async()=>{await account.UpdateProfileAsync(nickname.Text);if(avatar is not null)await account.UploadAvatarAsync(avatar);notice.Text="资料已保存。";},true);
   Label("修改密码：当前密码");PasswordHint();fields.Children.Add(oldPassword);Label("新密码");fields.Children.Add(password);Label("再次输入新密码");fields.Children.Add(again);Button("保存新密码",async()=>{ValidatePassword();await account.RequestAsync("/api/auth/password",new{currentPassword=oldPassword.Value,newPassword=password.Value});oldPassword.Value=password.Value=again.Value="";notice.Text="密码已更新，其他设备需要重新登录。";});
   Button("退出登录",async()=>{await account.LogoutAsync();DialogResult=false;Close();});
  }else if(step=="email"){
   Label("邮箱");
   if(login){
    AddLoginInput(email,"@");Label("密码");AddLoginInput(password,"\uE72E");
    var actions=new UniformGrid{Columns=2,Margin=new Thickness(0,16,0,0)};fields.Children.Add(actions);
    var submit=LoginAction("登录",async()=>{await account.SignInAsync(email.Text,password.Value);DialogResult=true;Close();},actions);
    submit.IsDefault=true;submit.Margin=new Thickness(0,12,4,0);
    var register=LoginAction("注册",()=>{Change("register");return Task.CompletedTask;},actions);
    register.Margin=new Thickness(4,12,0,0);
    LoginAction("忘记密码？",()=>{Change("reset");return Task.CompletedTask;},reset:true);
   }
   else{fields.Children.Add(email);if(AppRelease.IsPreview&&mode=="register"){Label("测试邀请码");fields.Children.Add(previewInvite);}Label("验证码");fields.Children.Add(code);Button("获取验证码",async()=>{if(DateTime.UtcNow<sendAfter)throw new InvalidOperationException("请等待一分钟后重发");await account.RequestAsync("/api/auth/code",new{address=email.Text,purpose=mode,previewInvite=AppRelease.IsPreview?previewInvite.Text.Trim():null},authenticated:false);sendAfter=DateTime.UtcNow.AddMinutes(1);notice.Text="验证码已发送，五分钟内有效。";});Button("验证邮箱",async()=>{ticket=await account.VerifyAsync(email.Text,code.Text,mode);step="password";Build();},true);Button("返回密码登录",()=>{Change("login");return Task.CompletedTask;});}
  }else{
   Label("设置密码");PasswordHint();fields.Children.Add(password);Label("再次输入密码");fields.Children.Add(again);if(mode=="register"){Label("昵称");fields.Children.Add(nickname);AddAvatarPreview();Button("选择头像（可稍后设置）",ChooseAvatarAsync);}
   Button(mode=="register"?"注册并登录":"保存新密码",async()=>{ValidatePassword();if(mode=="register"){await account.RegisterAsync(ticket,password.Value,nickname.Text);if(avatar is not null)try{await account.UploadAvatarAsync(avatar);}catch{MessageBox.Show(this,"账号已创建，头像可在个人资料中重新上传。");}DialogResult=true;Close();}else{await account.RequestAsync("/api/auth/reset",new{verificationToken=ticket,password=password.Value},authenticated:false);Change("login");notice.Text="密码已更新，请使用新密码登录。";}},true);Button("重新验证邮箱",()=>{Change(mode);return Task.CompletedTask;});
  }
  if(mode=="login")
  {
   Button("检查连接",async()=>{
    showConnection=true;Build();notice.Text="正在检查连接…";
    notice.Text=await ConnectionRoute.CheckAsync(account.Origin);
   });
   if(showConnection)
   {
    var direct=new CheckBox{Content="仅 VoiceBridge 使用直连",IsChecked=ConnectionRoute.Direct,Margin=new Thickness(0,12,0,0),Foreground=LabelBrush};
    direct.Checked+=(_,_)=>ConnectionRoute.SetDirect(true);direct.Unchecked+=(_,_)=>ConnectionRoute.SetDirect(false);
    fields.Children.Add(direct);
   }
  }
  fields.Children.Add(notice);
 }
 private void AddAvatarPreview(){preview=new Image{Width=72,Height=72,Stretch=Stretch.UniformToFill,HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,16,0,0),Clip=new EllipseGeometry(new Point(36,36),36,36)};if(avatar is not null){using var memory=new MemoryStream(avatar);var image=new BitmapImage();image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.StreamSource=memory;image.EndInit();preview.Source=image;}else if(account.User?.AvatarUrl is {} url)preview.Source=new BitmapImage(new Uri(account.Origin+url));else preview.Visibility=Visibility.Collapsed;fields.Children.Add(preview);}
 
 private void PasswordHint()=>fields.Children.Add(new TextBlock
 {
  Text="6–128 个字符，至少包含字母、数字、符号中的两类。",
  Foreground=new SolidColorBrush(Color.FromRgb(184,184,184)),FontSize=12,Margin=new Thickness(0,0,0,6)
 });
 private void ValidatePassword()
 {
  int length=0;
  bool letters=false,digits=false,symbols=false;
  foreach(var rune in password.Value.Normalize().EnumerateRunes())
  {
   length++;
   letters|=Rune.IsLetter(rune);
   digits|=Rune.IsDigit(rune);
   symbols|=Rune.GetUnicodeCategory(rune) is UnicodeCategory.ConnectorPunctuation or UnicodeCategory.DashPunctuation
    or UnicodeCategory.OpenPunctuation or UnicodeCategory.ClosePunctuation or UnicodeCategory.InitialQuotePunctuation
    or UnicodeCategory.FinalQuotePunctuation or UnicodeCategory.OtherPunctuation or UnicodeCategory.MathSymbol
    or UnicodeCategory.CurrencySymbol or UnicodeCategory.ModifierSymbol or UnicodeCategory.OtherSymbol;
  }
  if(length is <6 or >128)throw new InvalidOperationException("密码需要 6–128 个字符。");
  if(!(letters&&digits||letters&&symbols||digits&&symbols))throw new InvalidOperationException("密码至少包含字母、数字、符号中的两类。");
  if(password.Value!=again.Value)throw new InvalidOperationException("两次输入的密码不一致。");
 }
 private Task ChoosePresetAsync()
 {
  var panel=new WrapPanel{Margin=new Thickness(12)};
  var dialog=new Window{Owner=this,Title="选择默认头像",Width=390,Height=420,WindowStartupLocation=WindowStartupLocation.CenterOwner,Background=new SolidColorBrush(Color.FromRgb(24,30,40)),Content=new ScrollViewer{Content=panel}};
  Preset? picked=null;
  foreach(var preset in RoomPresets.Avatars)
  {
   var image=new Image{Source=new BitmapImage(preset.Source!),Width=66,Height=66,Stretch=Stretch.UniformToFill};
   var item=new Button{Content=image,Padding=new Thickness(3),Margin=new Thickness(4),ToolTip=preset.Name};
   System.Windows.Automation.AutomationProperties.SetName(item,preset.Name);
   item.Click+=(_,_)=>{picked=preset;dialog.DialogResult=true;};
   panel.Children.Add(item);
  }
  if(dialog.ShowDialog()==true&&picked?.Source is {} source)
  {
   using var resource=Application.GetResourceStream(source)?.Stream??throw new InvalidOperationException("默认头像资源无法打开");
   using var memory=new MemoryStream();resource.CopyTo(memory);avatar=memory.ToArray();
   if(preview is not null){preview.Source=new BitmapImage(source);preview.Visibility=Visibility.Visible;}
   notice.Text="头像已选择，保存后同步。";
  }
  return Task.CompletedTask;
 }
 private Task ChooseAvatarAsync(){var dialog=new OpenFileDialog{Title="选择头像",Filter="图片|*.png;*.jpg;*.jpeg;*.webp;*.bmp"};if(dialog.ShowDialog(this)!=true)return Task.CompletedTask;if(new FileInfo(dialog.FileName).Length>8*1024*1024)throw new InvalidOperationException("请选择小于 8MB 的图片");var image=new BitmapImage();image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.DecodePixelWidth=1024;image.UriSource=new Uri(dialog.FileName);image.EndInit();image.Freeze();int side=Math.Min(image.PixelWidth,image.PixelHeight);var cropped=new CroppedBitmap(image,new Int32Rect((image.PixelWidth-side)/2,(image.PixelHeight-side)/2,side,side));var scaled=new TransformedBitmap(cropped,new ScaleTransform(256d/side,256d/side));var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(scaled));using var output=new MemoryStream();encoder.Save(output);avatar=output.ToArray();if(preview is not null){using var memory=new MemoryStream(avatar);var loaded=new BitmapImage();loaded.BeginInit();loaded.CacheOption=BitmapCacheOption.OnLoad;loaded.StreamSource=memory;loaded.EndInit();preview.Source=loaded;preview.Visibility=Visibility.Visible;}notice.Text="头像已选择，将在保存时上传。";return Task.CompletedTask;}
}
public sealed class PasswordField:Grid
{
 private readonly PasswordBox hidden=new(){MaxLength=256,Padding=new Thickness(10,8,10,8),MinHeight=38,Background=new SolidColorBrush(Color.FromRgb(32,32,32)),Foreground=Brushes.White};private readonly TextBox shown=new(){MaxLength=256,Visibility=Visibility.Collapsed,Margin=new Thickness(0)};private bool visible;
 public string Value{get=>visible?shown.Text:hidden.Password;set{shown.Text=value;hidden.Password=value;}}
 internal void SetLoginAppearance(bool login,Style? textStyle)
 {
  if(login)shown.Style=textStyle;
  else shown.ClearValue(StyleProperty);
  hidden.Background=login?Brushes.Transparent:new SolidColorBrush(Color.FromRgb(32,32,32));
  if(login)hidden.BorderThickness=new Thickness(0);
  else hidden.ClearValue(Control.BorderThicknessProperty);
 }
 public PasswordField(string name="密码"){System.Windows.Automation.AutomationProperties.SetName(hidden,name);System.Windows.Automation.AutomationProperties.SetName(shown,name);ColumnDefinitions.Add(new());ColumnDefinitions.Add(new(){Width=GridLength.Auto});Children.Add(hidden);Children.Add(shown);var toggle=new Button{Content="显示",MinWidth=52,Margin=new Thickness(8,0,0,0),Padding=new Thickness(8,4,8,4)};System.Windows.Automation.AutomationProperties.SetName(toggle,"显示"+name);SetColumn(toggle,1);toggle.Click+=(_,_)=>{var current=Value;visible=!visible;Value=current;hidden.Visibility=visible?Visibility.Collapsed:Visibility.Visible;shown.Visibility=visible?Visibility.Visible:Visibility.Collapsed;toggle.Content=visible?"隐藏":"显示";System.Windows.Automation.AutomationProperties.SetName(toggle,(visible?"隐藏":"显示")+name);};Children.Add(toggle);}
}
