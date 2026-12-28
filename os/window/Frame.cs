using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace SwarmOS.Window;

/// <summary>
/// The window that SwarmOS is in. QEMU draws the screen in a window of its own, which is made a part of this one, so that it looks
/// and closes like any program: closing it shuts SwarmOS down properly instead of pulling its plug.
///
/// Shut down in SwarmOS's menu closes the window, Restart starts SwarmOS again in it, and Sleep puts the window away until it is
/// brought back, with SwarmOS standing still meanwhile.
/// </summary>
sealed class Frame : Form
{
    /// <summary>How long SwarmOS gets to shut down before the person is asked whether to end it the hard way.</summary>
    const int Patience = 25, PatienceWhenSlow = 120;

    readonly Machine machine;
    readonly Panel screen = new() { Dock = DockStyle.Fill, BackColor = Color.FromArgb(0x14, 0x16, 0x1c) };
    readonly Label word = new()
    {
        Dock = DockStyle.Fill, ForeColor = Color.FromArgb(0xd6, 0xda, 0xe3), Font = new Font("Segoe UI", 14), TextAlign = ContentAlignment.MiddleCenter
    };
    readonly Timer timer = new() { Interval = 200 };
    readonly Stopwatch leavingFor = new();
    IntPtr inside;
    /// <summary>Resting: stopped where it stood. Asleep: a SwarmOS from before it could ask for that went to sleep by itself.</summary>
    enum Rest { Awake, Resting, Asleep }

    Rest rest;
    bool leaving, asking, full;
    Rectangle before;
    FormWindowState stateBefore;

    static string Place => Path.Combine(Program.Home, "window.txt");

    public Frame(Machine machine)
    {
        this.machine = machine;
        Text = Program.Name;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = screen.BackColor;
        StartPosition = FormStartPosition.Manual;
        MinimumSize = new Size(640, 480);
        var free = System.Windows.Forms.Screen.PrimaryScreen.WorkingArea;
        Bounds = new Rectangle(free.Left + free.Width / 10, free.Top + free.Height / 10, free.Width * 8 / 10, free.Height * 8 / 10);
        Remember(read: true);
        word.Text = machine.Fast ? "SwarmOS is starting…" : "SwarmOS is starting. Without the help of the processor this takes several minutes…";
        screen.Controls.Add(word);
        Controls.Add(screen);
        machine.Happened += happened => Later(() => Happened(happened));
        machine.Gone += () => Later(Close);
        timer.Tick += (_, _) => Tick();
        screen.Resize += (_, _) => { if (inside != IntPtr.Zero) Native.Fit(inside, screen.ClientSize.Width, screen.ClientSize.Height); };
    }

    void Later(Action what)
    {
        try
        {
            if (IsHandleCreated && !IsDisposed) BeginInvoke(what);
        }
        catch (Exception closed) when (closed is InvalidOperationException or ObjectDisposedException) { /* the window is gone already */ }
    }

    /// <summary>Where the window was the last time, if that is still on a screen.</summary>
    void Remember(bool read)
    {
        try
        {
            if (!read)
            {
                var place = WindowState == FormWindowState.Normal && !full ? Bounds : full ? before : RestoreBounds;
                var large = full ? stateBefore == FormWindowState.Maximized : WindowState == FormWindowState.Maximized;
                File.WriteAllText(Place, $"{place.Left} {place.Top} {place.Width} {place.Height} {(large ? 1 : 0)}");
                return;
            }
            var saved = Array.ConvertAll(File.ReadAllText(Place).Split(' '), int.Parse);
            var was = new Rectangle(saved[0], saved[1], saved[2], saved[3]);
            if (saved.Length != 5 || was.Width < MinimumSize.Width || was.Height < MinimumSize.Height || !SystemInformation.VirtualScreen.IntersectsWith(was)) return;
            Bounds = was;
            if (saved[4] == 1) WindowState = FormWindowState.Maximized;
        }
        catch (Exception none) when (none is IOException or UnauthorizedAccessException or FormatException or OverflowException or IndexOutOfRangeException) { /* then as it comes */ }
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        machine.Start(screen.ClientSize);
        timer.Start();
    }

    void Tick()
    {
        if (inside == IntPtr.Zero)
        {
            // QEMU opens its window by itself, a moment after it starts.
            if (Native.WindowOf(machine.Id) is var found && found != IntPtr.Zero)
            {
                Native.Adopt(found, screen.Handle, screen.ClientSize.Width, screen.ClientSize.Height);
                inside = found;
                word.Visible = false;
                Program.Note("the screen is in the window");
            }
        }
        // Keys go to whichever window has them. Ours passes them on to the screen inside.
        else if (Native.GetForegroundWindow() == Handle && Native.GetFocus() != inside && !asking)
        {
            Native.SetFocus(inside);
        }
        if (leaving && !asking && leavingFor.Elapsed.TotalSeconds > (machine.Fast ? Patience : PatienceWhenSlow))
        {
            asking = true;
            var end = Program.Ask(
                "SwarmOS has not shut down yet.\n\nEnd it all the same? What was not saved there is lost. " +
                "If its screen says that it is putting a newer version in place, press Cancel and wait until that is done.");
            asking = false;
            if (end)
            {
                Program.Note("ended the hard way");
                machine.Say("quit");
            }
            else
            {
                leaving = false;
                Text = Program.Name;
            }
        }
    }

    void Happened(string happened)
    {
        switch (happened)
        {
            // Sleep in SwarmOS's menu: the window goes away until it is wanted, and SwarmOS stands still, using no processor.
            case "REST":
                machine.Say("stop");
                Away(Rest.Resting);
                break;
            // A SwarmOS from before it knew how to ask: it has gone to sleep by itself.
            case "SUSPEND":
                Away(Rest.Asleep);
                break;
            // From that sleep its screen stays dark, because the screen's driver can't wake. Starting anew is the way back,
            // and nothing is lost by it: SwarmOS put everything on the disk before it slept.
            case "WAKEUP":
                rest = Rest.Awake;
                Text = Program.Name;
                if (!leaving) machine.Say("system_reset");
                break;
        }
    }

    void Away(Rest how)
    {
        rest = how;
        Text = $"{Program.Name} (asleep)";
        if (full) Full(false);
        WindowState = FormWindowState.Minimized;
    }

    /// <summary>Brought back by the person: SwarmOS goes on.</summary>
    void Wake()
    {
        if (rest == Rest.Awake || WindowState == FormWindowState.Minimized) return;
        if (rest == Rest.Resting)
        {
            machine.Say("cont");
            rest = Rest.Awake;
            Text = Program.Name;
        }
        else machine.Say("system_wakeup");
    }

    /// <summary>Whatever is asked of SwarmOS next, it has to be going to hear it.</summary>
    void Rouse()
    {
        if (rest == Rest.Resting) machine.Say("cont");
        if (rest == Rest.Asleep) machine.Say("system_wakeup");
        rest = Rest.Awake;
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        Wake();
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        // F11 is ours only while this window is in front.
        Native.RegisterHotKey(Handle, 1, 0x4000 /* once */, 0x7A /* F11 */);
        Wake();
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        Native.UnregisterHotKey(Handle, 1);
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == Native.Forward)
        {
            if (WindowState == FormWindowState.Minimized) WindowState = full || stateBefore == FormWindowState.Maximized ? FormWindowState.Maximized : FormWindowState.Normal;
            Native.SetForegroundWindow(Handle);
            Activate();
            return;
        }
        if (message.Msg == Native.WM_HOTKEY && message.WParam == new IntPtr(1))
        {
            Full(!full);
            return;
        }
        base.WndProc(ref message);
    }

    /// <summary>Over the whole screen, without a frame, and back. F11 does both.</summary>
    void Full(bool on)
    {
        if (on == full) return;
        if (on)
        {
            stateBefore = WindowState;
            before = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            full = true;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = System.Windows.Forms.Screen.FromControl(this).Bounds;
        }
        else
        {
            full = false;
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = before;
            WindowState = stateBefore == FormWindowState.Maximized ? FormWindowState.Maximized : FormWindowState.Normal;
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs closing)
    {
        if (!machine.HasEnded)
        {
            if (closing.CloseReason is CloseReason.WindowsShutDown or CloseReason.TaskManagerClosing)
            {
                // Windows won't wait long. SwarmOS is told, and what it does not manage ends with this program, like a stick pulled out.
                Rouse();
                machine.Say("system_powerdown");
                for (var clock = Stopwatch.StartNew(); !machine.HasEnded && clock.Elapsed.TotalSeconds < 4;) System.Threading.Thread.Sleep(100);
            }
            else
            {
                closing.Cancel = true;
                if (!leaving)
                {
                    // As the power button of a computer does it: SwarmOS puts everything away and switches off, which ends QEMU.
                    leaving = true;
                    leavingFor.Restart();
                    Text = $"{Program.Name}: shutting down…";
                    Program.Note("asked to shut down");
                    Rouse();
                    machine.Say("system_powerdown");
                }
            }
        }
        if (!closing.Cancel) Remember(read: false);
        base.OnFormClosing(closing);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) timer.Dispose();
        base.Dispose(disposing);
    }
}
