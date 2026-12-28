using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

namespace SwarmOS;

/// <summary>
/// The part that stays on the Windows desktop: it starts SwarmOS, is the way back to it in Windows' bar while it is open, and
/// puts Windows back on the screen when SwarmOS ends or stops answering.
/// </summary>
sealed class Guard : ApplicationContext
{
    const string Downloads = "https://github.com/bobdub/swarm-space/releases/tag/swarm-browser";

    readonly Process desktop;
    readonly EventWaitHandle alive, leave;
    readonly NotifyIcon icon;
    readonly Door door;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 1000 };
    string last = Program.Name;
    int quiet;
    bool ended;

    /// <summary>Opens SwarmOS and stays until it is closed. True when the person chose Restart there.</summary>
    public static bool Run()
    {
        if (Browser.Find() is null)
        {
            if (Program.Ask("SwarmOS needs Swarm Browser, which is not installed on this computer yet.\n\nOpen the page to get it? Start SwarmOS again after that."))
                using (Process.Start(Downloads)) { }
            return false;
        }
        // The browser runs once for each account, so a second start would only open a window on the Windows desktop.
        if (Browser.IsOpen)
        {
            if (!Program.Ask("Swarm Browser is open. SwarmOS uses the same account, so the browser has to close first. Your tabs come back in SwarmOS.\n\nClose it and go on?")) return false;
            if (!Browser.Close())
            {
                Program.Tell("Swarm Browser did not close. Maybe it asks you something. Close it, then start SwarmOS again.");
                return false;
            }
        }

        // Windows' bar is remembered, not the room it left: the screen may have another size by the end.
        var windowsBar = Native.BarOfWindows();
        Native.MakeDesktop(Program.Name); // held until this program ends
        using var alive = new EventWaitHandle(false, EventResetMode.AutoReset, Program.Alive);
        using var leave = new EventWaitHandle(false, EventResetMode.AutoReset, Program.Leave);
        leave.Reset();
        using var desktop = Native.Start(Application.ExecutablePath, $"--desktop {Process.GetCurrentProcess().Id}", Program.Name);
        string? wrong = null;
        var ended = false;
        try
        {
            var clock = Stopwatch.StartNew();
            while (!Program.IsThere && !desktop.HasExited && clock.Elapsed.TotalSeconds < 30) Thread.Sleep(50);
            if (Program.IsThere && Native.ShowDesktop(Program.Name))
            {
                using var guard = new Guard(desktop, alive, leave);
                Application.Run(guard);
                ended = guard.ended;
            }
            else
            {
                wrong = "SwarmOS could not open its desktop here.";
            }
        }
        finally
        {
            Native.BackToWindows();
            Native.SetWorkArea(Native.FreeInWindows(windowsBar), fit: false);
        }
        if (!desktop.HasExited) End(desktop);
        else if (desktop.ExitCode == Program.Again && wrong is null)
        {
            // What was open there ends with its desktop, which can take a moment. The browser must be gone before it is opened anew.
            for (var i = 0; i < 100 && Browser.IsOpen; i++) Thread.Sleep(100);
            return true;
        }
        else if (!ended && desktop.ExitCode != 0)
            wrong ??= $"SwarmOS ended by a mistake of its own, so you are back in Windows. You can start it again.\n\nIf it said why, that is in {Program.Notes}";
        if (wrong is not null) Program.Tell(wrong);
        return false;
    }

    Guard(Process desktop, EventWaitHandle alive, EventWaitHandle leave)
    {
        this.desktop = desktop;
        this.alive = alive;
        this.leave = leave;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Go to SwarmOS", null, (_, _) => Go());
        menu.Items.Add("Shut down SwarmOS", null, (_, _) => Leave());
        icon = new NotifyIcon
        {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "SwarmOS is open", ContextMenuStrip = menu, Visible = true
        };
        icon.MouseClick += (_, click) => { if (click.Button == MouseButtons.Left) Go(); };
        icon.BalloonTipClicked += (_, _) => Go();
        door = new Door(Go, Leave) { Icon = icon.Icon };
        door.Stand();
        timer.Tick += (_, _) => Look();
        timer.Start();
    }

    void Go()
    {
        if (Program.IsThere) Native.ShowDesktop(Program.Name);
    }

    void Leave()
    {
        if (quiet < 10)
        {
            leave.Set();
            return;
        }
        if (!Program.Ask("SwarmOS does not answer. End it all the same? What was not saved there is lost.")) return;
        ended = true;
        End(desktop);
    }

    static void End(Process process)
    {
        try
        {
            process.Kill();
            process.WaitForExit(5000);
        }
        catch (Exception gone) when (gone is InvalidOperationException or Win32Exception) { /* it just ended */ }
    }

    void Look()
    {
        if (desktop.HasExited)
        {
            ExitThread();
            return;
        }
        quiet = alive.WaitOne(0) ? 0 : quiet + 1;
        var where = Native.InputDesktop;
        // A bar that hangs can't bring anybody back.
        if (where == Program.Name && quiet >= 30)
        {
            Native.BackToWindows();
            if (last == Program.Name) Say("SwarmOS does not answer, so you are back in Windows. The menu of this icon ends it.");
            where = Program.Windows;
        }
        else if (where == Program.Windows && last == Program.Name && Program.IsThere)
        {
            Say("SwarmOS sleeps, with everything in it still open. Click here to wake it.");
        }
        if (where is not null) last = where;
    }

    void Say(string words) => icon.ShowBalloonTip(10_000, Program.Name, words, ToolTipIcon.Info);

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            timer.Dispose();
            icon.Visible = false;
            icon.Dispose();
            door.Dispose();
        }
        base.Dispose(disposing);
    }
}

/// <summary>
/// The button in Windows' bar while SwarmOS is open, like that of any open program: pressing it goes there, and closing it leaves
/// SwarmOS. It is a window that stays minimized.
/// </summary>
sealed class Door : Form
{
    readonly Action go, leave;

    public Door(Action go, Action leave)
    {
        this.go = go;
        this.leave = leave;
        Text = Program.Name;
        StartPosition = FormStartPosition.Manual;
        Size = new Size(320, 120);
    }

    /// <summary>Without coming forward: the person is in SwarmOS now, and what they left in front in Windows stays in front.</summary>
    public void Stand() => Native.ShowWindow(Handle, Native.SW_SHOWMINNOACTIVE);

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == Native.WM_SYSCOMMAND)
        {
            switch (message.WParam.ToInt64() & 0xFFF0)
            {
                case 0xF120 or 0xF030: // restore, maximize
                    go();
                    return;
                case 0xF060: // close
                    leave();
                    return;
            }
        }
        base.WndProc(ref message);
        // Opened some other way.
        if (message.Msg == Native.WM_SIZE && message.WParam != new IntPtr(1))
        {
            Stand();
            go();
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs closing)
    {
        if (closing.CloseReason == CloseReason.UserClosing)
        {
            closing.Cancel = true;
            leave();
        }
        base.OnFormClosing(closing);
    }
}
