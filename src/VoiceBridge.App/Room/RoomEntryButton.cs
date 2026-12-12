// From Uiverse.io by vinodjangid07 - https://uiverse.io/vinodjangid07/soft-octopus-29
// MIT License, Copyright (c) vinodjangid07 (Vinod Jangid)
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace VoiceBridge.App.Room;

public sealed class RoomEntryButton : Button
{
    public static readonly DependencyProperty IsBusyProperty = DependencyProperty.Register(nameof(IsBusy), typeof(bool), typeof(RoomEntryButton),
        new PropertyMetadata(false, (sender, _) => ((RoomEntryButton)sender).UpdateGlyph(true)));
    public bool IsBusy { get => (bool)GetValue(IsBusyProperty); set => SetValue(IsBusyProperty, value); }

    public override void OnApplyTemplate()
    {
        base.OnApplyTemplate();
        if (GetTemplateChild("PART_Glyph") is Grid glyph)
        {
            glyph.RenderTransform = new RotateTransform();
            foreach (Border bar in glyph.Children)
                bar.RenderTransform = new TransformGroup { Children = [new ScaleTransform(), new RotateTransform(), new TranslateTransform()] };
        }
        UpdateGlyph(false);
    }

    private void UpdateGlyph(bool animate)
    {
        if (GetTemplateChild("PART_Glyph") is not Grid glyph) return;
        Set(glyph.RenderTransform as RotateTransform, RotateTransform.AngleProperty, IsBusy ? 180 : 0, 500);
        for (int i = 0; i < glyph.Children.Count; i++)
        {
            if (glyph.Children[i] is not Border bar || bar.RenderTransform is not TransformGroup transforms) continue;
            Set(transforms.Children[0], ScaleTransform.ScaleXProperty, IsBusy ? (i == 1 ? 0 : 1) : i == 1 ? 1 : .7, !IsBusy && i == 1 ? 800 : 500);
            Set(transforms.Children[1], RotateTransform.AngleProperty, IsBusy ? (1 - i) * 45 : 0, 500);
            Set(transforms.Children[2], TranslateTransform.YProperty, IsBusy ? 0 : (i - 1) * 14, 500);
        }

        void Set(Animatable? target, DependencyProperty property, double value, int milliseconds)
        {
            if (target is null) return;
            double previous = (double)target.GetValue(property);
            target.BeginAnimation(property, null);
            target.SetValue(property, value);
            if (animate && SystemParameters.ClientAreaAnimation && value != previous)
                target.BeginAnimation(property, new DoubleAnimation(previous,value,TimeSpan.FromMilliseconds(milliseconds)) { FillBehavior=FillBehavior.Stop });
        }
    }
}
