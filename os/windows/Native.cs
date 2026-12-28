using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace SwarmOS;

/// <summary>What Windows offers beyond .NET.</summary>
static class Native
{
    public const int WM_SIZE = 0x5, WM_CLOSE = 0x10, WM_WINDOWPOSCHANGING = 0x46, WM_SYSCOMMAND = 0x112, WM_HOTKEY = 0x312, WM_DPICHANGED = 0x2E0;
    public const int WS_EX_TOPMOST = 0x8, WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x8000000;
    public const int SW_MAXIMIZE = 3, SW_MINIMIZE = 6, SW_SHOWMINNOACTIVE = 7, SW_RESTORE = 9;
    public static readonly IntPtr HWND_BOTTOM = new(1), HWND_TOPMOST = new(-1);

    const uint GENERIC_ALL = 0x10000000, DESKTOP_READOBJECTS = 0x1, DESKTOP_SWITCHDESKTOP = 0x100;
    const uint SWP_NOSIZE = 1, SWP_NOMOVE = 2, SWP_NOACTIVATE = 0x10, CREATE_SUSPENDED = 0x4;
    const int WS_THICKFRAME = 0x40000, WS_EX_APPWINDOW = 0x40000;

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left, Top, Right, Bottom;
        public Rectangle Area => Rectangle.FromLTRB(Left, Top, Right, Bottom);
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct WINDOWPOS { public IntPtr hwnd, hwndInsertAfter; public int x, y, cx, cy; public uint flags; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO
    {
        public int cb;
        public string? lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PROCESSENTRY32
    {
        public int dwSize, cntUsage, th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public int th32ModuleID, cntThreads, th32ParentProcessID, pcPriClassBase, dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_ACCOUNTING_INFORMATION
    {
        public long TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime;
        public uint TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses;
    }

    delegate bool WindowSeen(IntPtr window, IntPtr extra);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr security);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr OpenDesktop(string name, int flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(int flags, bool inherit, uint access);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool GetUserObjectInformation(IntPtr handle, int which, StringBuilder text, int bytes, out int needed);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SwitchDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
    static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string text, int revision, out IntPtr descriptor, IntPtr size);
    [DllImport("advapi32.dll")]
    static extern bool GetSecurityDescriptorSacl(IntPtr descriptor, out bool present, out IntPtr list, out bool defaulted);
    [DllImport("advapi32.dll")]
    static extern int SetSecurityInfo(IntPtr handle, int kind, int what, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string? file, StringBuilder command, IntPtr process, IntPtr thread, bool inherit, uint flags,
        IntPtr environment, string? folder, ref STARTUPINFO start, out PROCESS_INFORMATION made);
    [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, int code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(int flags, int process);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32First(IntPtr snapshot, ref PROCESSENTRY32 entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32Next(IntPtr snapshot, ref PROCESSENTRY32 entry);
    [DllImport("kernel32.dll")] static extern bool ProcessIdToSessionId(int process, out int session);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr security, string? name);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits, int size);
    [DllImport("kernel32.dll")]
    static extern bool QueryInformationJobObject(IntPtr job, int kind, out JOBOBJECT_BASIC_ACCOUNTING_INFORMATION counts, int size, IntPtr needed);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("user32.dll")] static extern bool EnumWindows(WindowSeen seen, IntPtr extra);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] static extern IntPtr GetClassLongPtr(IntPtr window, int index);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, int which);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")]
    static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr w, IntPtr l, uint flags, uint milliseconds, out IntPtr result);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int which);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(int action, int number, ref RECT area, int save);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int how);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out RECT area);
    [DllImport("user32.dll")] public static extern int GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool RegisterShellHookWindow(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr window, int id, uint with, uint key);

    /// <summary>
    /// A desktop of its own, as the lock screen has one: a place for windows, apart from the others. It is there for as long as
    /// somebody holds it or a program runs on it.
    /// </summary>
    public static IntPtr MakeDesktop(string name)
    {
        var desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero);
        if (desktop == IntPtr.Zero) throw new Win32Exception();
        // As on Windows' own desktop: the programs Windows trusts least may use it too. The part of a browser that draws is one.
        if (ConvertStringSecurityDescriptorToSecurityDescriptor("S:(ML;;NW;;;LW)", 1, out var descriptor, IntPtr.Zero))
        {
            if (GetSecurityDescriptorSacl(descriptor, out _, out var label, out _))
                SetSecurityInfo(desktop, 7 /* a window object */, 0x10 /* the label */, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, label);
            LocalFree(descriptor);
        }
        return desktop;
    }

    /// <summary>Puts a desktop on the screen.</summary>
    public static bool ShowDesktop(string name)
    {
        var desktop = OpenDesktop(name, 0, false, DESKTOP_SWITCHDESKTOP);
        if (desktop == IntPtr.Zero) return false;
        var shown = SwitchDesktop(desktop);
        CloseDesktop(desktop);
        return shown;
    }

    /// <summary>
    /// Puts Windows' own desktop back on the screen. Should Windows take that only from a program on the desktop that is on the
    /// screen now, a copy of this program asks from there.
    /// </summary>
    public static void BackToWindows()
    {
        if (ShowDesktop(Program.Windows) || InputDesktop != Program.Name) return;
        try
        {
            using var there = Start(System.Windows.Forms.Application.ExecutablePath, "--back", Program.Name);
            there.WaitForExit(5000);
        }
        catch (Win32Exception) { /* nothing more to try */ }
    }

    /// <summary>The name of the desktop that is on the screen. Null when Windows keeps that to itself, as while it is locked.</summary>
    public static string? InputDesktop
    {
        get
        {
            var desktop = OpenInputDesktop(0, false, DESKTOP_READOBJECTS);
            if (desktop == IntPtr.Zero) return null;
            var name = new StringBuilder(256);
            var known = GetUserObjectInformation(desktop, 2, name, name.Capacity * 2, out _);
            CloseDesktop(desktop);
            return known ? name.ToString() : null;
        }
    }

    /// <summary>
    /// Starts a program, on a desktop of its own if one is named. What it starts itself is there too. In a job, it and
    /// all it starts end with the job.
    /// </summary>
    public static Process Start(string file, string arguments, string? desktop = null, Job? job = null, string? folder = null)
    {
        var start = new STARTUPINFO { cb = Marshal.SizeOf(typeof(STARTUPINFO)), lpDesktop = desktop };
        // In the folder that was named, such as the one a shortcut starts its program in, or else in the program's own.
        if (!CreateProcess(file, new StringBuilder($"\"{file}\" {arguments}"), IntPtr.Zero, IntPtr.Zero, false, CREATE_SUSPENDED, IntPtr.Zero,
            !string.IsNullOrEmpty(folder) && Directory.Exists(folder) ? folder : Path.GetDirectoryName(file), ref start, out var made)) throw new Win32Exception();
        try
        {
            if (job is not null && !AssignProcessToJobObject(job.Handle, made.hProcess)) throw new Win32Exception();
            var process = Process.GetProcessById(made.dwProcessId);
            _ = process.SafeHandle; // held from now on, so that it can still be asked how it ended
            ResumeThread(made.hThread);
            return process;
        }
        catch
        {
            TerminateProcess(made.hProcess, 1);
            throw;
        }
        finally
        {
            CloseHandle(made.hThread);
            CloseHandle(made.hProcess);
        }
    }

    /// <summary>What runs in it ends when it is let go of, or when this program ends in any way.</summary>
    public sealed class Job : IDisposable
    {
        public IntPtr Handle { get; }

        public Job()
        {
            Handle = CreateJobObject(IntPtr.Zero, null);
            var limits = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION { LimitFlags = 0x2000 /* end all when the job is closed */ };
            if (Handle == IntPtr.Zero || !SetInformationJobObject(Handle, 9, ref limits, Marshal.SizeOf(limits))) throw new Win32Exception();
        }

        /// <summary>How many programs run in it.</summary>
        public int Count => QueryInformationJobObject(Handle, 1, out var counts, Marshal.SizeOf(typeof(JOBOBJECT_BASIC_ACCOUNTING_INFORMATION)), IntPtr.Zero)
            ? (int)counts.ActiveProcesses : 0;

        public void Dispose() => CloseHandle(Handle);
    }

    /// <summary>The number and the parent of every program of this person that runs under this file name.</summary>
    public static Dictionary<int, int> Running(string fileName)
    {
        var found = new Dictionary<int, int>();
        ProcessIdToSessionId(Process.GetCurrentProcess().Id, out var here);
        var snapshot = CreateToolhelp32Snapshot(2, 0);
        var entry = new PROCESSENTRY32 { dwSize = Marshal.SizeOf(typeof(PROCESSENTRY32)) };
        for (var more = Process32First(snapshot, ref entry); more; more = Process32Next(snapshot, ref entry))
        {
            if (string.Equals(entry.szExeFile, fileName, StringComparison.OrdinalIgnoreCase)
                && ProcessIdToSessionId(entry.th32ProcessID, out var session) && session == here) found[entry.th32ProcessID] = entry.th32ParentProcessID;
        }
        CloseHandle(snapshot);
        return found;
    }

    /// <summary>The windows a person would count as open on this desktop, the front one first.</summary>
    public static List<IntPtr> OpenWindows()
    {
        var found = new List<IntPtr>();
        EnumWindows((window, _) =>
        {
            var extended = GetWindowLong(window, -20);
            var counts = (extended & WS_EX_APPWINDOW) != 0
                || (extended & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) == 0 && GetWindow(window, 4 /* its owner */) == IntPtr.Zero;
            if (counts && IsWindowVisible(window) && !IsCloaked(window) && TitleOf(window) != "") found.Add(window);
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static bool IsCloaked(IntPtr window) => DwmGetWindowAttribute(window, 14, out var cloaked, 4) == 0 && cloaked != 0;

    public static bool CanResize(IntPtr window) => (GetWindowLong(window, -16) & WS_THICKFRAME) != 0;

    public static string TitleOf(IntPtr window)
    {
        var text = new StringBuilder(256);
        GetWindowText(window, text, text.Capacity);
        return text.ToString();
    }

    public static int ProcessOf(IntPtr window)
    {
        GetWindowThreadProcessId(window, out var process);
        return process;
    }

    /// <summary>The window's small picture. It belongs to the window: never free it.</summary>
    public static IntPtr IconOf(IntPtr window)
    {
        foreach (var size in new[] { 2, 0, 1 })
        {
            SendMessageTimeout(window, 0x7F, new IntPtr(size), IntPtr.Zero, 2 /* not if it hangs */, 100, out var icon);
            if (icon != IntPtr.Zero) return icon;
        }
        var own = GetClassLongPtr(window, -34);
        return own != IntPtr.Zero ? own : GetClassLongPtr(window, -14);
    }

    public static void PutAt(IntPtr window, IntPtr after) => SetWindowPos(window, after, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);

    /// <summary>The part of the main screen that a maximized window fills. It is the same on every desktop.</summary>
    public static Rectangle WorkArea
    {
        get
        {
            var area = new RECT();
            SystemParametersInfo(0x30, 0, ref area, 0);
            return area.Area;
        }
    }

    /// <summary>The main screen as it is now. It always begins at 0,0.</summary>
    public static Rectangle MainScreen => new(0, 0, GetSystemMetrics(0), GetSystemMetrics(1));

    /// <summary>All screens together, as they are now.</summary>
    public static Rectangle AllScreens => new(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));

    /// <summary>What Windows' own bar takes from each side of the main screen. Only right while Windows is on the screen.</summary>
    public static System.Windows.Forms.Padding BarOfWindows()
    {
        var (screen, free) = (MainScreen, WorkArea);
        return new(Math.Max(0, free.Left - screen.Left), Math.Max(0, free.Top - screen.Top), Math.Max(0, screen.Right - free.Right), Math.Max(0, screen.Bottom - free.Bottom));
    }

    /// <summary>What a maximized window fills in Windows: the main screen as it is now, without Windows' bar.</summary>
    public static Rectangle FreeInWindows(System.Windows.Forms.Padding bar)
    {
        var screen = MainScreen;
        return Rectangle.FromLTRB(screen.Left + bar.Left, screen.Top + bar.Top, screen.Right - bar.Right, screen.Bottom - bar.Bottom);
    }

    /// <summary>With `fit`, the maximized windows of this desktop take the new size.</summary>
    public static void SetWorkArea(Rectangle to, bool fit)
    {
        if (to == WorkArea) return;
        var area = new RECT { Left = to.Left, Top = to.Top, Right = to.Right, Bottom = to.Bottom };
        SystemParametersInfo(0x2F, fit ? 1 : 0, ref area, 0);
    }
}
