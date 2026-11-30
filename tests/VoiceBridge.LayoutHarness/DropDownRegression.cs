using System.Windows;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using VoiceBridge.App.Audio;

internal static class DropDownRegression
{
    public static int Verify(DockPanel roomLayout, ComboBox talkMode, ComboBox source)
    {
        roomLayout.Width = double.NaN;
        roomLayout.Height = double.NaN;
        var host = new Window
        {
            Content = roomLayout,
            Width = 1080,
            Height = 760,
            ShowActivated = false,
            ShowInTaskbar = false,
            WindowStyle = WindowStyle.None,
            Opacity = 0
        };
        var sources = new[]
        {
            new AudioSource("music-a", "合成音源 A", true, []),
            new AudioSource("music-b", "合成音源 B", true, [])
        };
        host.Show();
        try
        {
            Drain(host.Dispatcher);
            source.ItemsSource = sources;
            int opens = 0;
            for (int i = 0; i < 12; i++)
            {
                VerifyOpen(talkMode, i % 2);
                VerifyOpen(source, i % sources.Length);
                opens += 2;
            }

            source.ItemsSource = Array.Empty<AudioSource>();
            Picker(source).Expand();
            Drain(host.Dispatcher);
            var emptyMarker = (Border)source.Template.FindName("GlideMarker", source);
            if (!source.IsDropDownOpen || emptyMarker.Visibility != Visibility.Collapsed)
                throw new InvalidOperationException("An empty audio source list failed to open.");
            Picker(source).Collapse();
            Drain(host.Dispatcher);
            return opens + 1;
        }
        finally
        {
            host.Close();
        }
    }

    private static void VerifyOpen(ComboBox combo, int index)
    {
        combo.ApplyTemplate();
        var marker = (Border)combo.Template.FindName("GlideMarker", combo);
        var templatePosition = new TranslateTransform();
        templatePosition.Freeze();
        marker.RenderTransform = templatePosition;
        combo.SelectedIndex = index;

        var picker = Picker(combo);
        picker.Expand();
        Drain(combo.Dispatcher);
        if (!combo.IsDropDownOpen || combo.SelectedIndex != index || marker.Visibility != Visibility.Visible ||
            marker.RenderTransform is not TranslateTransform { IsFrozen: false } position ||
            combo.ItemContainerGenerator.ContainerFromIndex(index) is not ComboBoxItem row ||
            marker.Parent is not UIElement host ||
            Math.Abs(position.Y - row.TranslatePoint(new Point(), host).Y) > .5)
            throw new InvalidOperationException($"The {combo.Name} drop-down failed to display selection {index}.");

        int next = (index + 1) % combo.Items.Count;
        combo.SelectedIndex = next;
        Drain(combo.Dispatcher);
        if (combo.SelectedIndex != next)
            throw new InvalidOperationException($"The {combo.Name} drop-down failed to select option {next}.");

        picker.Collapse();
        picker.Expand();
        picker.Collapse();
        Drain(combo.Dispatcher);
        if (combo.IsDropDownOpen)
            throw new InvalidOperationException($"The {combo.Name} drop-down did not close.");
    }

    private static IExpandCollapseProvider Picker(ComboBox combo) =>
        (IExpandCollapseProvider)new ComboBoxAutomationPeer(combo).GetPattern(PatternInterface.ExpandCollapse);

    private static void Drain(Dispatcher dispatcher) =>
        dispatcher.Invoke(() => { }, DispatcherPriority.ApplicationIdle);
}
