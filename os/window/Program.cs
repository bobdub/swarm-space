using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace SwarmOS.Window;

/// <summary>
/// The real SwarmOS in a window: the image that starts a computer from a stick, started in a virtual machine (QEMU) instead.
/// Everything of it is in one folder of this person, and nothing of Windows is changed. This is SwarmOS.exe, the file people get
/// for Windows. SwarmOS-Overlay.exe (os/windows) is the other way: the SwarmOS desktop over Windows itself, with no Linux in it.
/// </summary>
static class Program
{
    public const string Name = "SwarmOS";

    /// <summary>Where the virtual machine, its disk and its notes are kept. The folder has the name the file had first
    /// (SwarmOS-Linux.exe), and keeps it: the account of whoever used that one is in there.</summary>
    public static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SwarmOS-Linux");

    public static string Notes => Path.Combine(Home, "SwarmOS-Linux.log");

    [STAThread]
    static int Main(string[] arguments)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using var open = new Mutex(false, @"Local\SwarmOS-Linux");
        if (!Take(open))
        {
            // Open already: its window comes forward, and wakes if it was asleep.
            Native.PostMessage(Native.HWND_BROADCAST, Native.Forward, IntPtr.Zero, IntPtr.Zero);
            return 0;
        }
        try
        {
            // --image <SwarmOS.iso>: for who has the image already. Otherwise the first start fetches it.
            var image = arguments.Length == 2 && arguments[0] == "--image" ? Path.GetFullPath(arguments[1]) : null;
            Directory.CreateDirectory(Home);
            // The virtual machine and this program find each other's socket by standing in the same folder (Link.cs).
            Environment.CurrentDirectory = Home;
            Note($"start {Application.ProductVersion} on {Environment.OSVersion.VersionString}");
            var engine = Engine.Find();
            if (Hypervisor.Choose() is not { } fast) return 0;
            if (image is not null && File.Exists(Disk.Path))
            {
                Tell($"There is a SwarmOS here already, with what was done in it. To start over from another image, delete the folder {Home} first. That erases the account in it.");
                return 1;
            }
            if (image is not null && !File.Exists(image))
            {
                Tell($"There is no file {image}");
                return 1;
            }
            if (!File.Exists(Disk.Path) && !Setup.Run(engine, image)) return 0;
            using var machine = new Machine(engine, fast);
            using var window = new Frame(machine);
            Application.Run(window);
            Note($"end {machine.Ended}");
            if (machine.Failed is { } why) Tell($"SwarmOS could not start here.\n\n{why}\n\nMore is in {Notes}");
            return machine.Failed is null ? 0 : 1;
        }
        catch (Exception wrong)
        {
            Note(wrong.ToString());
            Tell($"SwarmOS ran into a mistake of its own and closed.\n\n{wrong.Message}\n\nMore is in {Notes}");
            return 1;
        }
        finally
        {
            open.ReleaseMutex();
        }
    }

    static bool Take(Mutex mutex)
    {
        try
        {
            return mutex.WaitOne(0);
        }
        catch (AbandonedMutexException) // the one that had it was ended
        {
            return true;
        }
    }

    static readonly object writing = new();

    public static void Note(string words)
    {
        try
        {
            lock (writing)
            {
                // Kept short: it is for finding out what went wrong the last few times.
                if (File.Exists(Notes) && new FileInfo(Notes).Length > 2_000_000) File.Delete(Notes);
                File.AppendAllText(Notes, $"{DateTime.Now:s} {words}\r\n");
            }
        }
        catch (Exception unwritten) when (unwritten is IOException or UnauthorizedAccessException) { /* then without a note */ }
    }

    /// <summary>In front of everything: a program that is not in front itself would otherwise ask from behind the other windows.</summary>
    const MessageBoxOptions InFront = (MessageBoxOptions)0x50000;

    public static bool Ask(string question) =>
        MessageBox.Show(question, Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button1, InFront) == DialogResult.OK;

    public static void Tell(string words) =>
        MessageBox.Show(words, Name, MessageBoxButtons.OK, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1, InFront);
}
