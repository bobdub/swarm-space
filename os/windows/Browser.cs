using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

namespace SwarmOS;

/// <summary>The Swarm Browser of this computer. SwarmOS uses it as it is, with the account that is in it.</summary>
static class Browser
{
    const string FileName = "Swarm Browser.exe";

    /// <summary>Where it is installed, or null. The file that runs without installing unpacks itself anew each time, so it can't be found.</summary>
    public static string? Find()
    {
        using var programs = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall");
        foreach (var name in programs?.GetSubKeyNames() ?? [])
        {
            using var program = programs!.OpenSubKey(name);
            if (program?.GetValue("DisplayName") is not string title || !title.StartsWith("Swarm Browser")) continue;
            var file = Regex.Replace(program.GetValue("DisplayIcon") as string ?? "", @",-?\d+$", "").Trim('"');
            if (Path.GetFileName(file) == FileName && File.Exists(file)) return file;
        }
        var usual = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Swarm Browser", FileName);
        return File.Exists(usual) ? usual : null;
    }

    /// <summary>The one that the others of it belong to, or 0 when it doesn't run.</summary>
    static int First()
    {
        var running = Native.Running(FileName);
        return running.FirstOrDefault(one => !running.ContainsKey(one.Value)).Key;
    }

    public static bool IsOpen => First() != 0;

    public static bool Owns(IntPtr window) => Native.Running(FileName).ContainsKey(Native.ProcessOf(window));

    /// <summary>
    /// Closes its windows on this desktop as the person would, and waits until it has put everything away. False when it stays,
    /// because a page asks something first.
    /// </summary>
    public static bool Close()
    {
        var first = First();
        if (first == 0) return true;
        foreach (var window in Native.OpenWindows().Where(window => Native.ProcessOf(window) == first))
            Native.PostMessage(window, Native.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);

        var clock = Stopwatch.StartNew();
        var outOfSight = Stopwatch.StartNew();
        while (clock.Elapsed.TotalSeconds < 20)
        {
            if (First() != first) return true;
            if (Native.OpenWindows().Any(window => Native.ProcessOf(window) == first)) outOfSight.Restart();
            // With "keep sharing" on it goes on without a window, for the sites it shares. Only its icon in the Windows bar could
            // end it then, and here there is no such bar.
            if (KeepsSharing && outOfSight.Elapsed.TotalSeconds > 5)
            {
                try
                {
                    using var process = Process.GetProcessById(first);
                    process.Kill();
                }
                catch (Exception gone) when (gone is ArgumentException or InvalidOperationException or Win32Exception) { /* it just ended */ }
            }
            Thread.Sleep(200);
        }
        return false;
    }

    static bool KeepsSharing
    {
        get
        {
            var file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Swarm Browser", "sharing.json");
            try
            {
                return Regex.IsMatch(File.ReadAllText(file), "\"keep\"\\s*:\\s*true");
            }
            catch (Exception none) when (none is IOException or UnauthorizedAccessException)
            {
                return false;
            }
        }
    }
}
