using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

namespace SwarmOS;

/// <summary>
/// The part that stays on the Windows desktop: it starts SwarmOS, shows an icon in the Windows bar while it is open, and puts
/// Windows back on the screen when SwarmOS ends or stops answering.
/// </summary>
sealed class Guard : ApplicationContext
{
    const string Downloads = "https://github.com/bobdub/swarm-space/releases/tag/swarm-browser";

    readonly Process desktop;
    readonly EventWaitHandle alive, leave;
    readonly NotifyIcon icon;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 1000 };
    string last = Program.Name;
    int quiet;
    bool ended;

    public static void Run()
    {
        if (Browser.Find() is null)
        {
            if (Program.Ask("SwarmOS needs Swarm Browser, which is not installed on this computer yet.\n\nOpen the page to get it? Start SwarmOS again after that."))
                using (Process.Start(Downloads)) { }
            return;
        }
        // The browser runs once for each account, so a second start would only open a window on the Windows desktop.
        if (Browser.IsOpen)
        {
            if (!Program.Ask("Swarm Browser is open. SwarmOS uses the same account, so the browser has to close first. Your tabs come back in SwarmOS.\n\nClose it and go on?")) return;
            if (!Browser.Close())
            {
                Program.Tell("Swarm Browser did not close. Maybe it asks you something. Close it, then start SwarmOS again.");
                return;
            }
        }

        var area = Native.WorkArea;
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
            Native.SetWorkArea(area, fit: false);
        }
        if (!desktop.HasExited) End(desktop);
        else if (!ended && desktop.ExitCode != 0)
            wrong ??= $"SwarmOS ended by a mistake of its own, so you are back in Windows. You can start it again.\n\nIf it said why, that is in {Program.Notes}";
        if (wrong is not null) Program.Tell(wrong);
    }

    Guard(Process desktop, EventWaitHandle alive, EventWaitHandle leave)
    {
        this.desktop = desktop;
        this.alive = alive;
        this.leave = leave;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Go to SwarmOS", null, (_, _) => Go());
        menu.Items.Add("Leave SwarmOS", null, (_, _) => Leave());
        icon = new NotifyIcon
        {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "SwarmOS is open", ContextMenuStrip = menu, Visible = true
        };
        icon.MouseClick += (_, click) => { if (click.Button == MouseButtons.Left) Go(); };
        icon.BalloonTipClicked += (_, _) => Go();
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
            Say("SwarmOS is still open. Click here to go back to it.");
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
        }
        base.Dispose(disposing);
    }
}
