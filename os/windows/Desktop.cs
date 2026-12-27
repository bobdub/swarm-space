using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace SwarmOS;

/// <summary>What is on the SwarmOS desktop besides the open programs: something behind them on every screen, and the bar.</summary>
static class Desktop
{
    public static readonly Color Dark = Color.FromArgb(0x14, 0x16, 0x1c), Lit = Color.FromArgb(0x2a, 0x2f, 0x3a), Light = Color.FromArgb(0xd6, 0xda, 0xe3);

    /// <summary>`guardId` is the part on the Windows desktop (Guard.cs).</summary>
    public static int Run(int guardId)
    {
        try
        {
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            AppDomain.CurrentDomain.UnhandledException += (_, wrong) => Fail(wrong.ExceptionObject);
            Process? guard = null;
            try
            {
                guard = Process.GetProcessById(guardId);
                _ = guard.SafeHandle;
            }
            catch (ArgumentException) { /* gone already: the bar leaves at once */ }

            var behind = new List<Behind>();
            void Cover()
            {
                foreach (var old in behind) old.Dispose();
                behind.Clear();
                behind.AddRange(Screen.AllScreens.Select(screen => new Behind(screen.Bounds)));
                foreach (var one in behind) one.Show();
            }
            Cover();
            // What the bar opens ends with this program, however that happens: nothing may go on where nobody sees it.
            using var job = new Native.Job();
            using var bar = new Bar(job, guard);
            SystemEvents.DisplaySettingsChanged += (_, _) => { Cover(); bar.Place(); };
            Application.Run(bar);
            return 0;
        }
        catch (Exception wrong)
        {
            Fail(wrong);
            return 1;
        }
    }

    /// <summary>A mistake of ours must not leave anybody on a desktop without a bar.</summary>
    static void Fail(object wrong)
    {
        try
        {
            File.AppendAllText(Program.Notes, $"{DateTime.Now:s} {wrong}\r\n");
        }
        catch (Exception unwritten) when (unwritten is IOException or UnauthorizedAccessException) { /* then without a note */ }
        Native.ShowDesktop(Program.Windows);
        Environment.Exit(1);
    }
}

/// <summary>Covers a screen, under everything else.</summary>
sealed class Behind : Form
{
    public Behind(Rectangle area)
    {
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = area;
        BackColor = Desktop.Dark;
        ShowInTaskbar = false;
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var made = base.CreateParams;
            made.ExStyle |= Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE;
            return made;
        }
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == Native.WM_WINDOWPOSCHANGING)
        {
            var place = (Native.WINDOWPOS)message.GetLParam(typeof(Native.WINDOWPOS));
            place.hwndInsertAfter = Native.HWND_BOTTOM;
            Marshal.StructureToPtr(place, message.LParam, false);
        }
        base.WndProc(ref message);
    }
}

/// <summary>The bar along the bottom: the browser, settings, open windows, battery and time. It looks like the one in os/files.</summary>
sealed class Bar : Form
{
    const int Thick = 36, Widest = 260;

    readonly Native.Job job;
    readonly Process? guard;
    readonly EventWaitHandle alive = new(false, EventResetMode.AutoReset, Program.Alive);
    readonly EventWaitHandle leave = new(false, EventResetMode.AutoReset, Program.Leave);
    readonly int shellHook = Native.RegisterWindowMessage("SHELLHOOK");
    readonly System.Windows.Forms.Timer timer = new() { Interval = 250 };
    readonly ToolTip hint = new() { ShowAlways = true };
    readonly Icon raven = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    readonly HashSet<IntPtr> known = [];
    readonly ContextMenuStrip menu;
    /// <summary>What Windows' own bar takes from each side of the main screen.</summary>
    readonly Padding windowsBar;
    EventWaitHandle? there;
    List<IntPtr> windows = [];
    IntPtr front;
    string shown = "";
    bool opened, leaving;

    public Bar(Native.Job job, Process? guard)
    {
        this.job = job;
        this.guard = guard;
        var (screen, free) = (Screen.PrimaryScreen.Bounds, Native.WorkArea);
        windowsBar = new Padding(free.Left - screen.Left, free.Top - screen.Top, screen.Right - free.Right, screen.Bottom - free.Bottom);

        Text = "SwarmOS bar";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        BackColor = Desktop.Dark;
        ShowInTaskbar = false;
        DoubleBuffered = true;
        menu = new ContextMenuStrip
        {
            BackColor = Desktop.Dark, ForeColor = Desktop.Light, ShowImageMargin = false, Font = new Font("Segoe UI", 10),
            Renderer = new ToolStripProfessionalRenderer(new MenuColors()) { RoundedEdges = false }
        };
        menu.Items.Add("&Sound", null, (_, _) => Open(Path.Combine(Environment.SystemDirectory, "SndVol.exe")));
        menu.Items.Add(new ToolStripMenuItem("&Windows for a moment", null, (_, _) => Native.ShowDesktop(Program.Windows))
        {
            ShortcutKeyDisplayString = "Ctrl+Alt+Backspace"
        });
        menu.Items.Add("&Leave SwarmOS", null, async (_, _) => await LeaveAll());
        timer.Tick += (_, _) => Tick();
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var made = base.CreateParams;
            made.ExStyle |= Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE | Native.WS_EX_TOPMOST;
            return made;
        }
    }

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        Native.RegisterShellHookWindow(Handle);
        Native.RegisterHotKey(Handle, 1, 0x2 | 0x1 | 0x4000 /* Ctrl, Alt, once */, 0x08 /* Backspace */);
        Place();
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        there = new EventWaitHandle(false, EventResetMode.ManualReset, Program.There);
        timer.Start();
    }

    /// <summary>Along the bottom of the main screen.</summary>
    public void Place()
    {
        var screen = Screen.PrimaryScreen.Bounds;
        var thick = Scaled(Thick);
        Bounds = new Rectangle(screen.Left, screen.Bottom - thick, screen.Width, thick);
        Invalidate();
    }

    int Scaled(int size) => size * Native.GetDpiForWindow(Handle) / 96;

    /// <summary>What a maximized window fills here: all above this bar.</summary>
    Rectangle Free => Rectangle.FromLTRB(Screen.PrimaryScreen.Bounds.Left, Screen.PrimaryScreen.Bounds.Top, Screen.PrimaryScreen.Bounds.Right, Top);

    /// <summary>And in Windows, where its own bar may be on any side.</summary>
    Rectangle FreeInWindows
    {
        get
        {
            var screen = Screen.PrimaryScreen.Bounds;
            return Rectangle.FromLTRB(screen.Left + windowsBar.Left, screen.Top + windowsBar.Top, screen.Right - windowsBar.Right, screen.Bottom - windowsBar.Bottom);
        }
    }

    protected override void WndProc(ref Message message)
    {
        base.WndProc(ref message);
        if (message.Msg == shellHook) LookAround();
        else if (message.Msg == Native.WM_HOTKEY) Native.ShowDesktop(Program.Windows);
        else if (message.Msg == Native.WM_DPICHANGED) Place();
    }

    async void Tick()
    {
        alive.Set();
        if (guard is null || guard.HasExited)
        {
            // Nobody else would bring the person back.
            timer.Stop();
            GoToWindows();
            Close();
            return;
        }
        // That size is one for all desktops, so each gets its own while it is on the screen.
        var where = Native.InputDesktop;
        if (where == Program.Name) Native.SetWorkArea(Free, fit: true);
        else if (where == Program.Windows) Native.SetWorkArea(FreeInWindows, fit: false);
        if (!opened && where == Program.Name)
        {
            opened = true;
            Open(Browser.Find());
        }
        LookAround();
        if (leave.WaitOne(0)) await LeaveAll();
    }

    void GoToWindows()
    {
        there?.Dispose();
        there = null;
        Native.ShowDesktop(Program.Windows);
        Native.SetWorkArea(FreeInWindows, fit: false);
    }

    void LookAround()
    {
        // In the order in which they were opened, so that none jumps.
        var open = Native.OpenWindows();
        windows = [.. windows.Where(open.Contains), .. open.Where(window => !windows.Contains(window)).Reverse()];
        known.IntersectWith(open);
        foreach (var window in open)
            if (known.Add(window) && Native.CanResize(window) && Browser.Owns(window)) Native.ShowWindowAsync(window, Native.SW_MAXIMIZE);

        front = Native.GetForegroundWindow();
        // A film over the whole screen is over the bar as well.
        Native.GetWindowRect(front, out var area);
        var covered = windows.Contains(front) && area.Area.Contains(Screen.PrimaryScreen.Bounds);
        Native.PutAt(Handle, covered ? Native.HWND_BOTTOM : Native.HWND_TOPMOST);

        var now = string.Join("\n", [$"{Clock} {Battery} {front}", .. windows.Select(window => window + Native.TitleOf(window))]);
        if (now == shown) return;
        shown = now;
        Invalidate();
    }

    static string Clock => DateTime.Now.ToString("HH:mm");

    static string Battery
    {
        get
        {
            var power = SystemInformation.PowerStatus;
            return power.BatteryChargeStatus.HasFlag(BatteryChargeStatus.NoSystemBattery) || power.BatteryLifePercent > 1
                ? "" : $"{power.BatteryLifePercent:P0}{(power.PowerLineStatus == PowerLineStatus.Online ? " +" : "")}";
        }
    }

    Rectangle BrowserButton => new(Scaled(4), 0, Scaled(34), Height);
    Rectangle SettingsButton => new(Scaled(38), 0, Scaled(34), Height);

    IEnumerable<(IntPtr window, Rectangle place)> Buttons()
    {
        var left = SettingsButton.Right + Scaled(6);
        var each = Math.Min(Scaled(Widest), (Width - left - Scaled(150)) / Math.Max(1, windows.Count));
        return windows.Select((window, index) => (window, new Rectangle(left + index * each, Scaled(2), each - Scaled(4), Height - Scaled(4))));
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        const TextFormatFlags Line = TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
        var canvas = e.Graphics;
        using var small = new Font("Segoe UI", Scaled(13), GraphicsUnit.Pixel);
        using var large = new Font("Segoe UI", Scaled(15), GraphicsUnit.Pixel);
        using var signs = new Font("Segoe MDL2 Assets", Scaled(17), GraphicsUnit.Pixel);
        using var lit = new SolidBrush(Desktop.Lit);
        canvas.DrawIcon(raven, Middle(BrowserButton, Scaled(24)));
        TextRenderer.DrawText(canvas, "\uE713", signs, SettingsButton, Desktop.Light, Line | TextFormatFlags.HorizontalCenter);
        foreach (var (window, place) in Buttons())
        {
            if (window == front) canvas.FillRectangle(lit, place);
            var picture = Middle(new Rectangle(place.Left + Scaled(6), place.Top, Scaled(20), place.Height), Scaled(18));
            if (Native.IconOf(window) is var handle && handle != IntPtr.Zero)
                using (var icon = Icon.FromHandle(handle)) canvas.DrawIcon(icon, picture);
            var text = Rectangle.FromLTRB(picture.Right + Scaled(6), place.Top, place.Right - Scaled(4), place.Bottom);
            TextRenderer.DrawText(canvas, Native.TitleOf(window), small, text, Desktop.Light, Line);
        }
        var end = new Rectangle(Width - Scaled(150), 0, Scaled(140), Height);
        TextRenderer.DrawText(canvas, Clock, large, end, Color.White, Line | TextFormatFlags.Right);
        end.Width -= Scaled(54);
        TextRenderer.DrawText(canvas, Battery, small, end, Desktop.Light, Line | TextFormatFlags.Right);
    }

    static Rectangle Middle(Rectangle place, int size) => new(place.Left + (place.Width - size) / 2, place.Top + (place.Height - size) / 2, size, size);

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        var words = BrowserButton.Contains(e.Location) ? "Swarm Browser" : SettingsButton.Contains(e.Location) ? "Sound, Windows and leaving"
            : e.X > Width - Scaled(60) ? DateTime.Now.ToString("D") : "";
        if (hint.GetToolTip(this) != words) hint.SetToolTip(this, words);
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (leaving) return;
        if (BrowserButton.Contains(e.Location))
        {
            Open(Browser.Find());
        }
        else if (SettingsButton.Contains(e.Location))
        {
            // Only the front program's menu closes by a click beside it.
            Native.SetForegroundWindow(Handle);
            hint.Hide(this);
            menu.Show(this, new Point(SettingsButton.Left, 0), ToolStripDropDownDirection.AboveRight);
        }
        else if (Buttons().FirstOrDefault(one => one.place.Contains(e.Location)).window is var window && window != IntPtr.Zero)
        {
            if (window == Native.GetForegroundWindow())
            {
                Native.ShowWindowAsync(window, Native.SW_MINIMIZE);
            }
            else
            {
                if (Native.IsIconic(window)) Native.ShowWindowAsync(window, Native.SW_RESTORE);
                Native.SetForegroundWindow(window);
            }
        }
        LookAround();
    }

    /// <summary>Opens a program here. The browser, when it is open, brings its window forward instead.</summary>
    void Open(string? file)
    {
        if (file is null || !File.Exists(file)) return;
        using (Native.Start(file, "", job: job)) { }
    }

    /// <summary>Closes what is open, then goes back to Windows for good.</summary>
    async Task LeaveAll()
    {
        if (leaving) return;
        leaving = true;
        Cursor = Cursors.WaitCursor;
        var closed = await Task.Run(() =>
        {
            if (!Browser.Close()) return false;
            foreach (var window in Native.OpenWindows()) Native.PostMessage(window, Native.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            for (var i = 0; i < 25 && Native.OpenWindows().Count > 0; i++) Thread.Sleep(200);
            return Native.OpenWindows().Count == 0;
        });
        if (!closed)
        {
            // Asked for from Windows' bar, the person may be over there.
            Native.ShowDesktop(Program.Name);
            if (!Program.Ask("Something is still open here, and maybe asks you something first.\n\nLeave SwarmOS all the same? What was not saved is lost."))
            {
                Cursor = Cursors.Default;
                leaving = false;
                return;
            }
        }
        GoToWindows();
        // The browser may be in the middle of installing its next version. That gets a minute to end.
        for (var i = 0; closed && i < 300 && job.Count > 0; i++) await Task.Delay(200);
        Close();
    }

    sealed class MenuColors : ProfessionalColorTable
    {
        public override Color ToolStripDropDownBackground => Desktop.Dark;
        public override Color MenuBorder => Desktop.Lit;
        public override Color MenuItemBorder => Desktop.Lit;
        public override Color MenuItemSelected => Desktop.Lit;
    }
}
