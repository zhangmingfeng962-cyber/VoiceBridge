// Motion reference from Uiverse.io by gharsh11032000 - https://uiverse.io/gharsh11032000/loud-chicken-53/
// MIT License, Copyright (c) 2026 gharsh11032000 (Harsh Gupta)
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace VoiceBridge.App.Room;

public sealed class RoomEntryButton : Button
{
    public static readonly DependencyProperty IsBusyProperty=DependencyProperty.Register(nameof(IsBusy),typeof(bool),typeof(RoomEntryButton),
        new PropertyMetadata(false,(sender,_)=>((RoomEntryButton)sender).UpdateGlyph(true)));
    private TranslateTransform? arrow;
    public bool IsBusy {get=>(bool)GetValue(IsBusyProperty);set=>SetValue(IsBusyProperty,value);}

    public override void OnApplyTemplate()
    {
        base.OnApplyTemplate();
        if(GetTemplateChild("PART_Glyph") is Grid glyph){arrow=new TranslateTransform();glyph.RenderTransform=arrow;}
        UpdateGlyph(false);
    }
    protected override void OnMouseEnter(MouseEventArgs e){base.OnMouseEnter(e);UpdateGlyph(true);}
    protected override void OnMouseLeave(MouseEventArgs e){base.OnMouseLeave(e);UpdateGlyph(true);}

    private void UpdateGlyph(bool animate)
    {
        if(arrow is null)return;
        double from=arrow.X, to=IsBusy||IsMouseOver?3:0;
        arrow.BeginAnimation(TranslateTransform.XProperty,null);
        arrow.X=to;
        if(animate&&SystemParameters.ClientAreaAnimation&&from!=to)
            arrow.BeginAnimation(TranslateTransform.XProperty,new DoubleAnimation(from,to,TimeSpan.FromMilliseconds(155)){FillBehavior=FillBehavior.Stop});
    }
}
