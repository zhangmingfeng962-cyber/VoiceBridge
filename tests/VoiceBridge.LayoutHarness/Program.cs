using System.IO;using System.Windows;using System.Windows.Controls;using System.Windows.Documents;using System.Windows.Media;using System.Windows.Media.Imaging;using VoiceBridge.App;using VoiceBridge.App.Room;using VoiceBridge.App.Audio;using VoiceBridge.Core;
internal static class Program{
[STAThread] static void Main(string[] args){
 Velopack.VelopackApp.Build().SetAutoApplyOnStartup(false).Run();var app=new App();app.InitializeComponent();var window=new MainWindow(new ProfileStore(Path.Combine(Path.GetTempPath(),"VoiceBridge-layout-only.json")));var root=(DockPanel)window.Content;window.Content=null;root.Background=Brushes.Black;root.SetValue(TextElement.FontFamilyProperty,window.FontFamily);root.SetValue(TextElement.FontSizeProperty,14d);root.SetValue(TextElement.ForegroundProperty,window.Foreground);
 ((Grid)window.FindName("LobbyView")).Visibility=Visibility.Collapsed;((Grid)window.FindName("RoomView")).Visibility=Visibility.Visible;((TextBlock)window.FindName("ViewTitle")).Text="界面验证 · 合成数据";((TextBlock)window.FindName("ViewHint")).Text="仅检查布局，没有麦克风、音乐或网络采集";
 ((FrameworkElement)window.FindName("VideoDock")).Visibility=Visibility.Visible;
 string[] videoButtons=["OpenButton","BrowserRoomButton"];
 var members=Enumerable.Range(0,8).Select(i=>new MemberRow(new RoomMember(i.ToString("x32"),i==1?"较长昵称的合成成员用于检查换行":"合成成员 "+(i+1),true,true,false,false,""),i==0,true,(_,_,_)=>{})).ToArray();((ItemsControl)window.FindName("MemberList")).ItemsSource=members;
 ((ComboBox)window.FindName("SourceBox")).ItemsSource=new[]{new AudioSource("synthetic","合成音源 · 无设备采集",false,[])};((ComboBox)window.FindName("SourceBox")).SelectedIndex=0;((TextBlock)window.FindName("SourceCountText")).Text="1 个合成音源";
 var roomToolsTab=(Button)window.FindName("RoomTabButton");
 roomToolsTab.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
 var output=Path.GetFullPath(args[0]);Directory.CreateDirectory(output);var results=new List<object>();foreach(double scale in new[]{1d,1.25,1.5,2d}){
 VisualTreeHelper.SetRootDpi(root,new DpiScale(scale,scale));root.Width=1060;root.Height=730;root.Measure(new Size(1060,730));root.Arrange(new Rect(0,0,1060,730));root.UpdateLayout();
 var controls=new Dictionary<string,Rect>();foreach(string name in new[]{"MicButton","TalkModeBox","MicGainSlider","SpeakerGainSlider","LeaveButton","MusicButton","MusicGainSlider"}.Concat(videoButtons)){var e=(FrameworkElement)window.FindName(name);var at=e.TransformToAncestor(root).Transform(new Point());var rect=new Rect(at,new Size(e.ActualWidth,e.ActualHeight));if(rect.Left<0||rect.Top<0||rect.Right>1061||rect.Bottom>731||rect.Width<1)throw new Exception("Control outside rendered root: "+name);controls[name]=rect;}
 int width=(int)Math.Ceiling(1060*scale),height=(int)Math.Ceiling(730*scale);var bitmap=new RenderTargetBitmap(width,height,96*scale,96*scale,PixelFormats.Pbgra32);bitmap.Render(root);var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(bitmap));using(var file=File.Create(Path.Combine(output,"native-dpi-"+(scale*100).ToString("0")+".png")))encoder.Save(file);results.Add(new{scale,pixels=new[]{width,height},actualDpi=VisualTreeHelper.GetDpi(root).PixelsPerDip,controls});}
 var scroll=(ScrollViewer)window.FindName("RoomToolsScroll");
 var manage=(Button)window.FindName("ManageButton");manage.Visibility=Visibility.Visible;
 root.Width=800;root.Height=580;root.Measure(new Size(800,580));root.Arrange(new Rect(0,0,800,580));root.UpdateLayout();
 ((Button)window.FindName("RoomSideButton")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));root.UpdateLayout();
 if(scroll.ScrollableHeight<=0)throw new Exception("The short window should require the room tools to scroll");
 scroll.ScrollToEnd();root.UpdateLayout();
 if(Math.Abs(scroll.VerticalOffset-scroll.ScrollableHeight)>1)throw new Exception("Unable to reach end of room tools");
 var managementRect=new Rect(manage.TransformToAncestor(root).Transform(new Point()),manage.RenderSize);
 if(managementRect.Bottom>580||managementRect.Width<1)throw new Exception("Bottom room controls are obscured");
 foreach(var name in videoButtons){
  var button=(Button)window.FindName(name);
  var rect=new Rect(button.TransformToAncestor(root).Transform(new Point()),button.RenderSize);
  if(rect.Bottom>580||rect.Right>800||rect.Width<1)throw new Exception("The narrow window obscures "+name);
 }
 var login=new VoiceBridge.App.Accounts.AccountWindow();
 var loginRoot=(DockPanel)login.Content;
 var loginCard=(Border)((ScrollViewer)loginRoot.Children[1]).Content;
 var form=(StackPanel)loginCard.Child;
 var loginLabels=form.Children.OfType<TextBlock>().Where(t=>t.Text is "登录" or "邮箱" or "密码").ToArray();
 if(loginLabels.Length!=3||loginCard.CornerRadius.TopLeft!=25)throw new Exception("Login form is missing its labels or card");
 foreach(var label in loginLabels)
    if(label.Foreground is not SolidColorBrush brush||brush.Color.R<200)throw new Exception("Unreadable login label: "+label.Text);
 ((Button)window.FindName("ChatTabButton")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
 ((ItemsControl)window.FindName("NavMembersList")).ItemsSource=members;
 ((FrameworkElement)window.FindName("RoomNavMembers")).Visibility=Visibility.Visible;
 ((TextBlock)window.FindName("RoomRailStatus")).Text="语音已连接";
 ((ItemsControl)window.FindName("ChatLog")).ItemsSource=new RoomChatLine[]{new(1,"合成成员 2","20:21","我在房间里等你"),new(2,"你","20:22","准备好了，一起开黑。")};
 foreach(double width in new[]{1120d,800d}){
  var dpi=1.25;VisualTreeHelper.SetRootDpi(root,new DpiScale(dpi,dpi));root.Width=width;root.Height=640;
  root.Measure(new Size(width,640));root.Arrange(new Rect(0,0,width,640));root.UpdateLayout();
  var chatInput=(FrameworkElement)window.FindName("ChatInput");var at=chatInput.TransformToAncestor(root).Transform(new Point());
  if(chatInput.ActualWidth<80||at.X+chatInput.ActualWidth>width||at.Y+chatInput.ActualHeight>640)throw new Exception("Chat input does not fit room workspace");
  var bitmap=new RenderTargetBitmap((int)(width*dpi),800,120,120,PixelFormats.Pbgra32);bitmap.Render(root);
  var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(bitmap));using var capture=File.Create(Path.Combine(output,"native-chat-"+width.ToString("0")+".png"));encoder.Save(capture);
 }
 roomToolsTab.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
 int? dropdowns=args.Contains("--exercise-dropdowns")
    ?DropDownRegression.Verify(root,(ComboBox)window.FindName("TalkModeBox"),(ComboBox)window.FindName("SourceBox"))
    :null;
 File.WriteAllText(Path.Combine(output,"layout-report.json"),System.Text.Json.JsonSerializer.Serialize(new{passed=true,offscreenWpfRendering=true,physicalMonitorSwitch=false,microphoneOpened=false,narrowRoomToolsReachBottom=true,visibleLoginLabels=true,chatInputFits=true,dropdowns,results}));
 Console.WriteLine(dropdowns is null?"Native WPF layout passed":"Native WPF layout and room drop-down interaction passed");app.Shutdown();
}}
