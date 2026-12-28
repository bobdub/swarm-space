using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace SwarmOS;

/// <summary>
/// Opens the SwarmOS desktop over Windows, on a desktop of its own, so that nothing of the Windows desktop is touched. It runs as
/// two programs that watch each other: one stays on the Windows desktop (Guard.cs), one is the SwarmOS desktop (Desktop.cs).
/// Whichever ends, in whatever way, the other puts Windows back on the screen.
/// </summary>
static class Program
{
    public const string Name = "SwarmOS", Windows = "Default";
    /// <summary>What the desktop ends with when the person chose Restart: it is to be opened again.</summary>
    public const int Again = 3;
    /// <summary>Signals between the two. There: SwarmOS can be gone to. Alive: its bar answers. Leave: the person wants out.</summary>
    public const string There = @"Local\SwarmOS-there", Alive = @"Local\SwarmOS-alive", Leave = @"Local\SwarmOS-leave";

    public static string Notes => Path.Combine(Path.GetTempPath(), "SwarmOS.log");

    [STAThread]
    static int Main(string[] arguments)
    {
        Application.EnableVisualStyles();
        if (arguments.Length == 2 && arguments[0] == "--desktop" && int.TryParse(arguments[1], out var guard)) return Desktop.Run(guard);
        if (arguments.Length == 1 && arguments[0] == "--back") return Native.ShowDesktop(Windows) ? 0 : 1; // see Native.BackToWindows
        if (arguments.Length is 2 or 3 && arguments[0] == "--tool") return Tools.Run(arguments[1], arguments.Length == 3 ? arguments[2] : null);

        using var open = new Mutex(false, @"Local\SwarmOS");
        // Open already: go there. If it is only on its way there, or closing, that is waited for.
        for (var clock = Stopwatch.StartNew(); !Take(open, 200);)
        {
            if (IsThere)
            {
                Native.ShowDesktop(Name);
                return 0;
            }
            if (clock.Elapsed.TotalSeconds > 90) return 1;
        }
        try
        {
            // Again for as long as the person chooses Restart.
            while (Guard.Run()) { }
        }
        finally
        {
            open.ReleaseMutex();
        }
        return 0;
    }

    static bool Take(Mutex mutex, int milliseconds)
    {
        try
        {
            return mutex.WaitOne(milliseconds);
        }
        catch (AbandonedMutexException) // the one that had it was ended
        {
            return true;
        }
    }

    public static bool IsThere
    {
        get
        {
            if (!EventWaitHandle.TryOpenExisting(There, out var there)) return false;
            there.Dispose();
            return true;
        }
    }

    /// <summary>In front of everything: a program that is not in front itself would otherwise ask from behind the other windows.</summary>
    const MessageBoxOptions InFront = (MessageBoxOptions)0x50000;

    public static bool Ask(string question) =>
        MessageBox.Show(question, Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button1, InFront) == DialogResult.OK;

    public static void Tell(string words) =>
        MessageBox.Show(words, Name, MessageBoxButtons.OK, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1, InFront);
}
