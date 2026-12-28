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

namespace SwarmOS;

/// <summary>What is on the SwarmOS desktop besides the open programs: something behind them on all screens, and the bar.</summary>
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

            using var behind = new Behind();
            behind.Show();
            // What the bar opens ends with this program, however that happens: nothing may go on where nobody sees it.
            using var job = new Native.Job();
            using var bar = new Bar(job, guard, behind);
            Application.Run(bar);
            return bar.Again ? Program.Again : 0;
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

/// <summary>Covers all screens, under everything else, with the picture of SwarmOS on each.</summary>
sealed class Behind : Form
{
    /// <summary>The same picture as in the image (os/files/usr/share/swarmos/background.jpg), built into this file.</summary>
    readonly Image? picture;

    public Behind()
    {
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = Native.AllScreens;
        BackColor = Desktop.Dark;
        ShowInTaskbar = false;
        DoubleBuffered = true;
        ResizeRedraw = true;
        using var built = typeof(Behind).Assembly.GetManifestResourceStream("background.jpg");
        if (built is not null) picture = Image.FromStream(built);
    }

    /// <summary>On every screen the picture fills it, and what does not fit is cut off evenly.</summary>
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (picture is null) return;
        e.Graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear;
        foreach (var screen in Screen.AllScreens)
        {
            var place = new Rectangle(screen.Bounds.Left - Left, screen.Bounds.Top - Top, screen.Bounds.Width, screen.Bounds.Height);
            var wider = (long)picture.Width * place.Height > (long)picture.Height * place.Width;
            var width = wider ? picture.Height * place.Width / place.Height : picture.Width;
            var height = wider ? picture.Height : picture.Width * place.Height / place.Width;
            e.Graphics.DrawImage(picture, place, new Rectangle((picture.Width - width) / 2, (picture.Height - height) / 2, width, height), GraphicsUnit.Pixel);
        }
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

/// <summary>The bar along the bottom: the menu, the browser, open windows, battery and time. It looks like the one in os/files.</summary>
sealed class Bar : Form
{
    const int Thick = 36, Widest = 260;

    readonly Native.Job job;
    readonly Process? guard;
    readonly Behind behind;
    readonly EventWaitHandle alive = new(false, EventResetMode.AutoReset, Program.Alive);
    readonly EventWaitHandle leave = new(false, EventResetMode.AutoReset, Program.Leave);
    readonly int shellHook = Native.RegisterWindowMessage("SHELLHOOK");
    readonly System.Windows.Forms.Timer timer = new() { Interval = 250 };
    readonly ToolTip hint = new() { ShowAlways = true };
    readonly Icon raven = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    readonly Icon? browser = Browser.Find() is { } file ? Icon.ExtractAssociatedIcon(file) : null;
    readonly HashSet<IntPtr> known = [];
    readonly ContextMenuStrip menu;
    /// <summary>What Windows' own bar takes from each side of the main screen.</summary>
    readonly Padding windowsBar;
    EventWaitHandle? there;
    List<IntPtr> windows = [];
    /// <summary>The screens that all of this was last laid out for.</summary>
    (Rectangle main, Rectangle all) screens;
    IntPtr front;
    string shown = "";
    bool opened, welcomed, leaving;

    /// <summary>The person chose Restart: SwarmOS is to be opened again once this has closed.</summary>
    public bool Again { get; private set; }

    public Bar(Native.Job job, Process? guard, Behind behind)
    {
        this.job = job;
        this.guard = guard;
        this.behind = behind;
        windowsBar = Native.BarOfWindows();

        Text = "SwarmOS bar";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        BackColor = Desktop.Dark;
        ShowInTaskbar = false;
        DoubleBuffered = true;
        menu = new ContextMenuStrip { Font = new Font("Segoe UI", 11) };
        Dress(menu);
        menu.Items.Add(Line("Swarm &Browser", () => Open(Browser.Find())));
        var tools = Line("&Tools");
        tools.DropDownItems.Add(Line("&Files", () => Tool(Tools.Files)));
        tools.DropDownItems.Add(Line("&Calculator", () => Tool(Tools.Calculator)));
        // conhost itself, because Windows 11 would hand a bare cmd to its Terminal app, which only shows on Windows' desktop.
        tools.DropDownItems.Add(Line("&Terminal", () => Open(Path.Combine(Environment.SystemDirectory, "conhost.exe"), "cmd.exe /k cd /d \"%USERPROFILE%\"")));
        tools.DropDownItems.Add(Line("Text &editor", () => Tool(Tools.Editor)));
        Dress(tools.DropDown);
        menu.Items.Add(tools);
        var programs = Line("&Applications");
        programs.DropDownItems.Add(Line("Looking…"));
        Dress(programs.DropDown);
        var listed = false;
        programs.DropDownOpening += (_, _) =>
        {
            if (listed) return;
            listed = true;
            List(programs);
        };
        menu.Items.Add(programs);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(Line("S&ound", () => Open(Path.Combine(Environment.SystemDirectory, "SndVol.exe"))));
        menu.Items.Add(Line("&Welcome to SWARM", () => Tool(Tools.Welcome)));
        menu.Items.Add(new ToolStripSeparator());
        // As bobdub asked: Restart opens SwarmOS anew, Sleep rests it until it is used again, Shut down closes it.
        menu.Items.Add(Line("&Restart", async () => await LeaveAll(again: true)));
        var sleep = Line("&Sleep", () => Native.ShowDesktop(Program.Windows));
        sleep.ShortcutKeyDisplayString = "Ctrl+Alt+Backspace";
        menu.Items.Add(sleep);
        menu.Items.Add(Line("Shut &down", async () => await LeaveAll()));
        timer.Tick += (_, _) => Tick();
    }

    ToolStripMenuItem Line(string words, Action? does = null, Image? picture = null)
    {
        var line = new ToolStripMenuItem(words, picture) { ForeColor = Desktop.Light };
        if (does is not null) line.Click += (_, _) => does();
        return line;
    }

    void Dress(ToolStripDropDown list, bool pictures = false)
    {
        list.BackColor = Desktop.Dark;
        list.ForeColor = Desktop.Light;
        list.Font = menu.Font;
        list.Renderer = new MenuLook();
        if (list is ToolStripDropDownMenu lines) lines.ShowImageMargin = pictures;
    }

    /// <summary>The programs of this computer, by name. Where Windows keeps several in one folder, they are in one here too.</summary>
    void List(ToolStripMenuItem into)
    {
        into.DropDownItems.Clear();
        Dress(into.DropDown, pictures: true);
        var groups = new Dictionary<string, ToolStripMenuItem>(StringComparer.OrdinalIgnoreCase);
        var found = Programs.Find();
        var alone = found.GroupBy(one => one.Group, StringComparer.OrdinalIgnoreCase).Where(group => group.Count() == 1).Select(group => group.Key)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var program in found)
        {
            Image? picture = null;
            try
            {
                using var icon = Icon.ExtractAssociatedIcon(program.File);
                picture = icon is null ? null : new Bitmap(icon.ToBitmap(), SystemInformation.SmallIconSize);
            }
            catch (Exception none) when (none is IOException or ArgumentException or UnauthorizedAccessException) { /* then without a picture */ }
            var line = Line(program.Name.Replace("&", "&&"), () => Start(program), picture);
            if (program.Group == "" || alone.Contains(program.Group))
            {
                into.DropDownItems.Add(line);
                continue;
            }
            var name = program.Group.Split('\\')[0];
            if (!groups.TryGetValue(name, out var group))
            {
                groups[name] = group = Line(name.Replace("&", "&&"));
                Dress(group.DropDown, pictures: true);
                into.DropDownItems.Add(group);
            }
            group.DropDownItems.Add(line);
        }
        if (found.Count == 0) into.DropDownItems.Add(Line("None found") is var none ? Off(none) : null!);
    }

    static ToolStripMenuItem Off(ToolStripMenuItem line)
    {
        line.Enabled = false;
        return line;
    }

    void Start(Programs.Entry program)
    {
        try
        {
            using (Native.Start(program.File, program.Arguments, job: job, folder: program.Folder)) { }
        }
        catch (System.ComponentModel.Win32Exception refused)
        {
            Program.Tell(refused.NativeErrorCode == 740
                ? $"{program.Name} asks for an administrator, which SwarmOS can't give it. Start it in Windows."
                : $"{program.Name} did not start here: {refused.Message}");
        }
    }

    void Tool(string tool)
    {
        try
        {
            Tools.Open(tool, job: job);
        }
        catch (System.ComponentModel.Win32Exception) { /* nothing opens; the menu is still there */ }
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

    /// <summary>Along the bottom of the main screen, and behind it all the screens as they are now.</summary>
    void Place()
    {
        screens = (Native.MainScreen, Native.AllScreens);
        behind.Bounds = screens.all;
        var thick = Scaled(Thick);
        Bounds = new Rectangle(screens.main.Left, screens.main.Bottom - thick, screens.main.Width, thick);
        Invalidate();
    }

    int Scaled(int size) => size * Native.GetDpiForWindow(Handle) / 96;

    /// <summary>What a maximized window fills here: all above this bar.</summary>
    Rectangle Free => Rectangle.FromLTRB(screens.main.Left, screens.main.Top, screens.main.Right, Top);

    /// <summary>And in Windows, where its own bar may be on any side.</summary>
    Rectangle FreeInWindows => Native.FreeInWindows(windowsBar);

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
        // A screen was plugged in or changed its size. Asked each time: word of it does not always get to a desktop out of sight.
        if (screens != (Native.MainScreen, Native.AllScreens)) Place();
        // That size is one for all desktops, so each gets its own while it is on the screen.
        var where = Native.InputDesktop;
        if (where == Program.Name) Native.SetWorkArea(Free, fit: true);
        else if (where == Program.Windows) Native.SetWorkArea(FreeInWindows, fit: false);
        if (!opened && where == Program.Name)
        {
            opened = true;
            Open(Browser.Find());
        }
        // Once the browser is there, so that the welcome is not the first and only thing on an empty desktop.
        if (opened && !welcomed && windows.Any(Browser.Owns))
        {
            welcomed = true;
            if (Tools.FirstTime()) Tool(Tools.Welcome);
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
        var covered = windows.Contains(front) && area.Area.Contains(screens.main);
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

    Rectangle MenuButton => new(Scaled(4), Scaled(3), Scaled(92), Height - Scaled(6));
    Rectangle BrowserButton => new(Scaled(100), 0, Scaled(34), Height);

    IEnumerable<(IntPtr window, Rectangle place)> Buttons()
    {
        var left = BrowserButton.Right + Scaled(6);
        var each = Math.Min(Scaled(Widest), (Width - left - Scaled(150)) / Math.Max(1, windows.Count));
        return windows.Select((window, index) => (window, new Rectangle(left + index * each, Scaled(2), each - Scaled(4), Height - Scaled(4))));
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        const TextFormatFlags Line = TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
        var canvas = e.Graphics;
        using var small = new Font("Segoe UI", Scaled(13), GraphicsUnit.Pixel);
        using var large = new Font("Segoe UI", Scaled(15), GraphicsUnit.Pixel);
        using var lit = new SolidBrush(Desktop.Lit);
        // The menu looks like the button it is, with its name on it: it is the way to everything, and the way out.
        canvas.FillRectangle(lit, MenuButton);
        canvas.DrawIcon(raven, Middle(new Rectangle(MenuButton.Left + Scaled(4), MenuButton.Top, Scaled(28), MenuButton.Height), Scaled(22)));
        TextRenderer.DrawText(canvas, "Menu", large, Rectangle.FromLTRB(MenuButton.Left + Scaled(34), MenuButton.Top, MenuButton.Right, MenuButton.Bottom), Color.White, Line);
        canvas.DrawIcon(browser ?? raven, Middle(BrowserButton, Scaled(24)));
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
        var words = BrowserButton.Contains(e.Location) ? "Swarm Browser" : MenuButton.Contains(e.Location) ? "Programs, tools, Sleep, Restart and Shut down"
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
        else if (MenuButton.Contains(e.Location))
        {
            // Only the front program's menu closes by a click beside it.
            Native.SetForegroundWindow(Handle);
            hint.Hide(this);
            menu.Show(this, new Point(MenuButton.Left, 0), ToolStripDropDownDirection.AboveRight);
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
    void Open(string? file, string arguments = "")
    {
        if (file is null || !File.Exists(file)) return;
        using (Native.Start(file, arguments, job: job)) { }
    }

    /// <summary>Closes what is open, then goes back to Windows: for good, or with `again` until SwarmOS has opened anew.</summary>
    async Task LeaveAll(bool again = false)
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
            if (!Program.Ask($"Something is still open here, and maybe asks you something first.\n\n{(again ? "Restart" : "Shut down")} SwarmOS all the same? What was not saved is lost."))
            {
                Cursor = Cursors.Default;
                leaving = false;
                return;
            }
        }
        Again = again;
        GoToWindows();
        // The browser may be in the middle of installing its next version. That gets a minute to end.
        for (var i = 0; closed && i < 300 && job.Count > 0; i++) await Task.Delay(200);
        Close();
    }

    sealed class MenuLook() : ToolStripProfessionalRenderer(new MenuColors())
    {
        /// <summary>The arrow of a line that opens more: Windows would draw it black on this dark ground.</summary>
        protected override void OnRenderArrow(ToolStripArrowRenderEventArgs arrow)
        {
            arrow.ArrowColor = Desktop.Light;
            base.OnRenderArrow(arrow);
        }
    }

    sealed class MenuColors : ProfessionalColorTable
    {
        public override Color ToolStripDropDownBackground => Desktop.Dark;
        public override Color ImageMarginGradientBegin => Desktop.Dark;
        public override Color ImageMarginGradientMiddle => Desktop.Dark;
        public override Color ImageMarginGradientEnd => Desktop.Dark;
        public override Color MenuBorder => Desktop.Lit;
        public override Color MenuItemBorder => Desktop.Lit;
        public override Color MenuItemSelected => Desktop.Lit;
        public override Color MenuItemSelectedGradientBegin => Desktop.Lit;
        public override Color MenuItemSelectedGradientEnd => Desktop.Lit;
        public override Color MenuItemPressedGradientBegin => Desktop.Lit;
        public override Color MenuItemPressedGradientEnd => Desktop.Lit;
        public override Color SeparatorDark => Desktop.Lit;
        public override Color SeparatorLight => Desktop.Lit;
    }
}
