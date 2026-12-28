using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace SwarmOS.Window;

/// <summary>
/// A virtual machine is fast only when the processor runs it directly. On Windows that goes through the Windows Hypervisor
/// Platform, a part of Windows 10 and 11 that is off until somebody turns it on. Without it QEMU works everything out in
/// software, which is many times slower.
/// </summary>
static class Hypervisor
{
    /// <summary>True for fast, false for slow, null when the person would rather not start.</summary>
    public static bool? Choose()
    {
        if (Native.HypervisorWorks) return true;
        if (Native.HasHypervisorPlatform)
        {
            Program.Note("hypervisor platform is on but does not work");
            return Program.Ask(
                "SwarmOS can't run at full speed on this computer yet.\n\n" +
                "The part of Windows it needs is turned on, but does not work. Either Windows has not been restarted since, or virtualization " +
                "is switched off in the computer's own settings (BIOS or UEFI), where it is named Intel VT-x, Intel Virtualization Technology, AMD-V or SVM.\n\n" +
                "Start SwarmOS all the same? It works, but is very slow.") ? false : null;
        }
        Program.Note("hypervisor platform is off");
        var answer = MessageBox.Show(
            "SwarmOS runs at full speed only with a part of Windows named \"Windows Hypervisor Platform\", which is off on this computer.\n\n" +
            "Yes: turn it on. Windows asks for an administrator, and has to be restarted once.\n\n" +
            "No: start SwarmOS without it. That works, but is very slow.",
            Program.Name, MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button1, (MessageBoxOptions)0x50000);
        if (answer == DialogResult.No) return false;
        if (answer != DialogResult.Yes) return null;
        try
        {
            var start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "dism.exe"),
                "/online /enable-feature /featurename:HypervisorPlatform /all /norestart")
            {
                UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden
            };
            using var turning = Process.Start(start)!;
            turning.WaitForExit();
            Program.Note($"dism ended with {turning.ExitCode}");
            // 3010: done, and a restart is needed.
            if (turning.ExitCode is 0 or 3010) Program.Tell("It is turned on. Restart Windows, then start SwarmOS again.");
            else Program.Tell("Windows could not turn it on. You can do it by hand: search Windows for \"Turn Windows features on or off\", tick \"Windows Hypervisor Platform\" and restart.");
        }
        catch (Win32Exception) // the person said no to the administrator question
        {
            Program.Tell("Nothing was changed.");
        }
        return null;
    }
}
