using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace VoiceBridge.App;

public sealed class WakeTrack : FrameworkElement
{
    private const int BarCount=32;
    private const double Rest=12d/56;
    private static readonly Brush Filled=Brush(128,201,213);
    private static readonly Brush Empty=Brush(65,69,69);
    private double head, velocity, speed, acceleration, target;
    private long lastFrame;
    private bool animating;

    public static readonly DependencyProperty ValueProperty=DependencyProperty.Register(nameof(Value),typeof(double),typeof(WakeTrack),new PropertyMetadata(0d,Changed));
    public static readonly DependencyProperty MinimumProperty=DependencyProperty.Register(nameof(Minimum),typeof(double),typeof(WakeTrack),new PropertyMetadata(0d,Changed));
    public static readonly DependencyProperty MaximumProperty=DependencyProperty.Register(nameof(Maximum),typeof(double),typeof(WakeTrack),new PropertyMetadata(100d,Changed));
    public double Value { get=>(double)GetValue(ValueProperty);set=>SetValue(ValueProperty,value); }
    public double Minimum { get=>(double)GetValue(MinimumProperty);set=>SetValue(MinimumProperty,value); }
    public double Maximum { get=>(double)GetValue(MaximumProperty);set=>SetValue(MaximumProperty,value); }

    public WakeTrack()
    {
        IsHitTestVisible=false;
        Unloaded+=(_,_)=>Stop();
        IsVisibleChanged+=(_,_)=>{if(!IsVisible)Stop();};
    }

    private static Brush Brush(byte r,byte g,byte b)
    {
        var brush=new SolidColorBrush(Color.FromRgb(r,g,b));brush.Freeze();return brush;
    }

    private static void Changed(DependencyObject source,DependencyPropertyChangedEventArgs args)
    {
        var track=(WakeTrack)source;
        var next=track.Maximum>track.Minimum?Math.Clamp((track.Value-track.Minimum)/(track.Maximum-track.Minimum)*100,0,100):0;
        if(Math.Abs(next-track.target)<.001)return;
        track.target=next;
        if(track.IsVisible&&track.IsLoaded&&SystemParameters.ClientAreaAnimation&&track.TemplatedParent is Slider slider&&
            (track.animating||slider.IsMouseCaptureWithin||slider.IsKeyboardFocusWithin||
             slider.IsMouseOver&&Mouse.LeftButton==MouseButtonState.Pressed))
        {
            if(track.animating)return;
            track.animating=true;track.lastFrame=Stopwatch.GetTimestamp();
            CompositionTarget.Rendering+=track.Animate;
        }
        else track.Stop();
    }

    private void Animate(object? sender,EventArgs args)
    {
        double dt=Math.Clamp(Stopwatch.GetElapsedTime(lastFrame).TotalSeconds,0,.05);
        lastFrame=Stopwatch.GetTimestamp();
        (head,velocity)=Spring(head,velocity,target,9.23/.3,1,dt);
        (speed,acceleration)=Spring(speed,acceleration,velocity,20,1.25,dt);
        if(!SystemParameters.ClientAreaAnimation||Math.Abs(head-target)<.015&&Math.Abs(speed)<.45)Stop();
        else InvalidateVisual();
    }

    private void Stop()
    {
        if(animating)CompositionTarget.Rendering-=Animate;
        animating=false;head=target;velocity=speed=acceleration=0;InvalidateVisual();
    }

    private static (double Position,double Velocity) Spring(double position,double velocity,double target,double frequency,double ratio,double dt)
    {
        double offset=position-target;
        if(ratio==1)
        {
            double carry=velocity+frequency*offset,weight=Math.Exp(-frequency*dt);
            return (target+(offset+carry*dt)*weight,(velocity-frequency*carry*dt)*weight);
        }
        double delta=Math.Sqrt(ratio*ratio-1),a=(-ratio+delta)*frequency,b=(-ratio-delta)*frequency;
        double c=(velocity-b*offset)/(a-b),d=offset-c,x=c*Math.Exp(a*dt),y=d*Math.Exp(b*dt);
        return (target+x+y,a*x+b*y);
    }

    protected override void OnRender(DrawingContext drawingContext)
    {
        double width=RenderSize.Width,height=RenderSize.Height;
        if(width<=0||height<=0)return;
        double cell=width/BarCount,barWidth=Math.Max(.5,cell-Math.Min(1.7,cell*.45)),
            index=head/100*(BarCount-1),intensity=Math.Clamp(Math.Abs(speed)/200,0,1);
        double amplitude=Math.Sqrt(intensity)*(.68+.32*intensity);
        double reach=2+(6-2)*amplitude;
        for(int i=0;i<BarCount;i++)
        {
            double d=i-index,radius=d*(speed<0?-1:1)<0?reach*1.6:reach*.7;
            double lift=Math.Abs(d)<radius?amplitude*Math.Pow(Math.Cos(Math.PI*d/(2*radius)),2):0;
            double h=height*(Rest+lift*(1-Rest));
            drawingContext.DrawRoundedRectangle(i<=Math.Round(index)?Filled:Empty,null,new Rect(i*cell,(height-h)/2,barWidth,h),barWidth/2,barWidth/2);
        }
    }
}
