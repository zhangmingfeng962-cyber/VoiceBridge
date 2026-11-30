using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows;
using System.Windows.Threading;
namespace VoiceBridge.App;
public partial class App : Application
{
    public bool ExternalWindow { get; init; }
    public bool SyntheticFixture { get; init; }
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);if(ExternalWindow)return;
        if (e.Args.Contains("--self-test")) { _ = SelfTest.RunAsync(e.Args); return; }
        bool fixture = SyntheticFixture || e.Args.Contains("--ui-fixture");
        var window = new MainWindow(fixture ? new VoiceBridge.Core.ProfileStore(System.IO.Path.Combine(System.IO.Path.GetTempPath(),"VoiceBridge-ui-fixture-preferences.json")) : null); MainWindow = window; ShutdownMode = ShutdownMode.OnMainWindowClose;
        if(fixture)window.Loaded += async (_,_) => { try { await window.EnterSyntheticFixtureAsync(); } catch(Exception ex) { System.IO.File.WriteAllText(System.IO.Path.Combine(System.IO.Path.GetTempPath(),"VoiceBridge-ui-fixture-error.txt"),ex.ToString()); } };
        else if(e.Args.FirstOrDefault(value=>value.StartsWith(AppRelease.Scheme+":",StringComparison.OrdinalIgnoreCase)) is {} link)window.Loaded += async (_,_) => await window.ReceiveLinkAsync(link);
        window.Show();
    }
    private void GlideLoaded(object sender,RoutedEventArgs e)
    {
        if(sender is not ComboBox combo)return;
        combo.DropDownOpened-=GlideOpened;
        combo.DropDownOpened+=GlideOpened;
    }

    private void GlideOpened(object? sender,EventArgs e)
    {
        if(sender is not ComboBox combo||
            combo.Template?.FindName("GlideSurface",combo) is not Border popup||
            combo.Template.FindName("GlideMarker",combo) is not Border marker||
            marker.Parent is not UIElement host)
            return;

        // WPF can freeze transforms declared in control templates.
        var position=new TranslateTransform();
        marker.RenderTransform=position;
        marker.Visibility=Visibility.Collapsed;
        DispatcherOperation? initialHighlight=null;

        void Move(ComboBoxItem? item,bool animate)
        {
            if(!combo.IsDropDownOpen||item is null||item.ActualHeight<=0||!host.IsAncestorOf(item))return;
            double target=item.TranslatePoint(new Point(),host).Y;
            double previous=position.Y;
            marker.Visibility=Visibility.Visible;
            marker.Height=item.ActualHeight;
            position.BeginAnimation(TranslateTransform.YProperty,null);
            position.Y=target;
            if(SystemParameters.ClientAreaAnimation&&animate&&previous!=target)
                position.BeginAnimation(TranslateTransform.YProperty,new DoubleAnimation(previous,target,TimeSpan.FromMilliseconds(220)){EasingFunction=new CubicEase{EasingMode=EasingMode.EaseOut},FillBehavior=FillBehavior.Stop});
        }
        ComboBoxItem? hovered=null;
        void Hover(object sender,MouseEventArgs args)
        {
            var item=ItemsControl.ContainerFromElement(combo,args.OriginalSource as DependencyObject) as ComboBoxItem;
            if(item is not null&&item.IsEnabled&&!ReferenceEquals(item,hovered)){hovered=item;Move(item,true);}
        }
        void ClearTags(object sender,MouseEventArgs args)=>hovered=null;
        void KeyMoved(object sender,KeyEventArgs args)
        {
            if(args.Key is Key.Down or Key.Up or Key.Home or Key.End)
                Move(Keyboard.FocusedElement as ComboBoxItem??combo.ItemContainerGenerator.ContainerFromIndex(combo.SelectedIndex) as ComboBoxItem,false);
        }
        void Cleanup(object? sender,EventArgs args)
        {
            initialHighlight?.Abort();
            combo.DropDownClosed-=Cleanup;combo.Unloaded-=Cleanup;popup.MouseMove-=Hover;popup.MouseLeave-=ClearTags;combo.PreviewKeyUp-=KeyMoved;
            position.BeginAnimation(TranslateTransform.YProperty,null);
            popup.BeginAnimation(UIElement.OpacityProperty,null);
        }
        popup.MouseMove+=Hover;popup.MouseLeave+=ClearTags;combo.PreviewKeyUp+=KeyMoved;combo.DropDownClosed+=Cleanup;combo.Unloaded+=Cleanup;
        initialHighlight=combo.Dispatcher.BeginInvoke(DispatcherPriority.Loaded,()=>Move(combo.ItemContainerGenerator.ContainerFromIndex(Math.Max(0,combo.SelectedIndex)) as ComboBoxItem,false));
        if(SystemParameters.ClientAreaAnimation)popup.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(0,1,TimeSpan.FromMilliseconds(180)){EasingFunction=new CubicEase{EasingMode=EasingMode.EaseOut},FillBehavior=FillBehavior.Stop});
    }

    private void ButtonPress(object sender,System.Windows.Input.MouseButtonEventArgs e){if(sender is not System.Windows.Controls.Button b||!SystemParameters.ClientAreaAnimation||b.Name is "MicButton" or "MusicButton" or "NoiseButton" or "SpeakerButton")return;if(b.RenderTransform is not System.Windows.Media.ScaleTransform)b.RenderTransform=new System.Windows.Media.ScaleTransform(1,1);b.RenderTransformOrigin=new Point(.5,.5);var scale=(System.Windows.Media.ScaleTransform)b.RenderTransform;scale.BeginAnimation(System.Windows.Media.ScaleTransform.ScaleXProperty,new System.Windows.Media.Animation.DoubleAnimation(.98,TimeSpan.FromMilliseconds(80)));scale.BeginAnimation(System.Windows.Media.ScaleTransform.ScaleYProperty,new System.Windows.Media.Animation.DoubleAnimation(.98,TimeSpan.FromMilliseconds(80)));}
    private void ButtonRelease(object sender,System.Windows.Input.MouseEventArgs e){if(sender is not System.Windows.Controls.Button b||b.RenderTransform is not System.Windows.Media.ScaleTransform scale)return;scale.BeginAnimation(System.Windows.Media.ScaleTransform.ScaleXProperty,new System.Windows.Media.Animation.DoubleAnimation(1,TimeSpan.FromMilliseconds(120)));scale.BeginAnimation(System.Windows.Media.ScaleTransform.ScaleYProperty,new System.Windows.Media.Animation.DoubleAnimation(1,TimeSpan.FromMilliseconds(120)));}
}
