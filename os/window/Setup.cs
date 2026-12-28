using System;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SwarmOS.Window;

/// <summary>The first start: says what will be fetched, fetches it, and shows how far it is.</summary>
sealed class Setup : Form
{
    readonly Label word = new() { AutoSize = false, Location = new Point(20, 20), Size = new Size(480, 60), Font = new Font("Segoe UI", 10) };
    readonly ProgressBar bar = new() { Location = new Point(20, 88), Size = new Size(480, 22), Maximum = 1000 };
    readonly Button cancel = new() { Text = "Cancel", Location = new Point(410, 126), Size = new Size(90, 28) };
    readonly CancellationTokenSource stop = new();
    readonly Engine engine;
    readonly string? image;
    bool made;

    Setup(Engine engine, string? image)
    {
        this.engine = engine;
        this.image = image;
        Text = Program.Name;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(520, 170);
        StartPosition = FormStartPosition.CenterScreen;
        word.Text = "Asking for the newest SwarmOS…";
        Controls.AddRange([word, bar, cancel]);
        cancel.Click += (_, _) => Close();
    }

    /// <summary>True when the disk is there afterwards. With `image` it is made from that file, and nothing is fetched.</summary>
    public static bool Run(Engine engine, string? image)
    {
        using var setup = new Setup(engine, image);
        Application.Run(setup);
        return setup.made;
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        void Show(double share, string what)
        {
            try
            {
                BeginInvoke(() =>
                {
                    bar.Value = (int)(Math.Max(0, Math.Min(1, share)) * 1000);
                    word.Text = what;
                });
            }
            catch (InvalidOperationException) { /* the window was closed meanwhile */ }
        }
        try
        {
            if (image is not null)
            {
                await Disk.FromFiles(engine, [image], Show, stop.Token);
                Program.Note($"disk made from {image}");
                made = true;
                Close();
                return;
            }
            var listed = await Disk.Newest(stop.Token);
            var needs = Disk.Needs(listed);
            if (Disk.Free < needs)
            {
                Program.Tell($"SwarmOS needs {needs / 1e9:N1} GB of free room on this drive to set itself up, and there are {Disk.Free / 1e9:N1} GB. Make some room, then start it again.");
                Close();
                return;
            }
            if (!Program.Ask(
                $"This is the first start, so SwarmOS fetches its system now: {listed.Size / 1e9:N1} GB from GitHub, signed by Swarm Space.\n\n" +
                $"It is kept in {Program.Home}, with everything you do in SwarmOS. That file grows as you use it, up to 64 GB.\n\nFetch it?"))
            {
                Close();
                return;
            }
            await Disk.Make(engine, listed, Show, stop.Token);
            made = true;
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { /* the person closed it */ }
        catch (Exception wrong)
        {
            Program.Note(wrong.ToString());
            if (!IsDisposed) Program.Tell(image is null
                ? $"SwarmOS could not fetch its system.\n\n{wrong.Message}\n\nWhat was fetched so far is kept. Check the connection and start SwarmOS again."
                : $"SwarmOS could not make its disk from {image}.\n\n{wrong.Message}");
        }
        if (!IsDisposed) Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs closing)
    {
        stop.Cancel();
        base.OnFormClosing(closing);
    }
}
