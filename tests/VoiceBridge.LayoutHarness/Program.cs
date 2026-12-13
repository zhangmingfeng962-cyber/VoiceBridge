using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using VoiceBridge.App;
using VoiceBridge.App.Room;
using VoiceBridge.Core;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        Velopack.VelopackApp.Build().SetAutoApplyOnStartup(false).Run();
        var app=new App();
        app.InitializeComponent();
        var window=new MainWindow(new ProfileStore(Path.Combine(Path.GetTempPath(),"VoiceBridge-layout-only.json")));
        var root=(DockPanel)window.Content;
        window.Content=null;
        root.SetValue(TextElement.FontFamilyProperty,window.FontFamily);
        root.SetValue(TextElement.ForegroundProperty,window.Foreground);
        T Find<T>(string name) where T:FrameworkElement => (T)window.FindName(name);
        Find<Grid>("LobbyView").Visibility=Visibility.Collapsed;
        Find<Grid>("RoomView").Visibility=Visibility.Visible;
        Find<StackPanel>("AudioToolbar").Visibility=Find<StackPanel>("VideoDock").Visibility=Visibility.Visible;
        Find<TextBlock>("ViewTitle").Text="夜航开黑";
        Find<TextBlock>("ViewHint").Text="邀请房间，2 / 8 人";
        Find<TextBlock>("RoomRailStatus").Text="已连接";
        Find<ItemsControl>("MemberList").ItemsSource=Enumerable.Range(1,5).Select(i=>new MemberRow(
            new RoomMember(i.ToString("x32"),"合成成员 "+i,true,true,true,false,"",AvatarUrl:"/avatar-preset-p0"+i+".png"),i==1,true,(_,_,_)=>{})).ToArray();
        Find<ItemsControl>("ChatLog").ItemsSource=new RoomChatLine[]{
            new(1,"合成成员 2","20:21","大家晚上好！"),
            new(2,"你","20:22","开黑截图.png · 42 KiB",new RoomAttachment(new string('a',32),"开黑截图.png",43008,true))
        };
        string output=Path.GetFullPath(args[0]);
        Directory.CreateDirectory(output);
        var controls=new[]{"MicTrigger","SpeakerTrigger","OpenButton","CameraTrigger","MusicTrigger","ChatFileButton","ChatEmojiButton"};
        var results=new List<object>();
        foreach(var (scale,width) in new[]{(1d,1120d),(1.25,1120),(1.5,1024),(2d,800)})
        {
            VisualTreeHelper.SetRootDpi(root,new DpiScale(scale,scale));
            root.Width=width;root.Height=700;
            root.Measure(new Size(width,700));root.Arrange(new Rect(0,0,width,700));root.UpdateLayout();
            if(Find<StackPanel>("CompactRoomNav").Visibility==Visibility.Visible)
                Find<Button>("RoomSideButton").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            root.UpdateLayout();
            foreach(string name in controls)
            {
                var element=Find<FrameworkElement>(name);
                var position=element.TransformToAncestor(root).Transform(new Point());
                if(element.ActualWidth<20||position.X<0||position.Y<0||position.X+element.ActualWidth>width+1||position.Y+element.ActualHeight>701)
                    throw new InvalidOperationException("Control outside rendered root: "+name);
            }
            int pixels=(int)(width*scale);
            var bitmap=new RenderTargetBitmap(pixels,(int)(700*scale),96*scale,96*scale,PixelFormats.Pbgra32);
            bitmap.Render(root);
            var encoder=new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(bitmap));
            using(var file=File.Create(Path.Combine(output,"native-dpi-"+(scale*100).ToString("0")+".png")))encoder.Save(file);
            results.Add(new {scale,pixels,dpi=VisualTreeHelper.GetDpi(root).PixelsPerDip});
        }
        foreach(var (popup,trigger) in new[]{("MicSettingsPopup","MicTrigger"),("SpeakerSettingsPopup","SpeakerTrigger"),("MusicSettingsPopup","MusicTrigger")})
        {
            var panel=Find<Popup>(popup);
            if(panel.Child is not FrameworkElement card||Find<Button>(trigger)!=panel.PlacementTarget)throw new InvalidOperationException("Missing control panel: "+popup);
            card.Measure(new Size(350,400));
            if(card.DesiredSize.Height<80||card.DesiredSize.Width>380)throw new InvalidOperationException("Invalid control panel size");
        }
        File.WriteAllText(Path.Combine(output,"layout-report.json"),JsonSerializer.Serialize(new {passed=true,results}));
        Console.WriteLine("Room toolbar, compact chat and native settings panels verified.");
        app.Shutdown();
    }
}
