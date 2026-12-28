using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace System.Runtime.CompilerServices
{
    /// <summary>Records need this, and the .NET of Windows has none.</summary>
    static class IsExternalInit;
}

namespace SwarmOS.Window
{
    /// <summary>What Windows offers beyond .NET.</summary>
    static class Native
    {
        public const int WM_SYSCOMMAND = 0x112, WM_HOTKEY = 0x312, WM_CLOSE = 0x10;
        public const int SW_RESTORE = 9;
        public static readonly IntPtr HWND_BROADCAST = new(0xffff);
        const int GWL_STYLE = -16;
        const long WS_CHILD = 0x40000000, WS_POPUP = 0x80000000, WS_CAPTION = 0xC00000, WS_THICKFRAME = 0x40000, WS_SYSMENU = 0x80000,
            WS_MINIMIZEBOX = 0x20000, WS_MAXIMIZEBOX = 0x10000;
        const uint SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20, SWP_SHOWWINDOW = 0x40;

        /// <summary>Sent to every window by a second start, so that the one that is open comes forward.</summary>
        public static readonly int Forward = RegisterWindowMessage("SwarmOS-Linux-forward");

        [StructLayout(LayoutKind.Sequential)]
        struct MEMORYSTATUSEX
        {
            public int dwLength, dwMemoryLoad;
            public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual;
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
            public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }

        delegate bool WindowSeen(IntPtr window, IntPtr extra);

        [DllImport("user32.dll")] static extern bool EnumWindows(WindowSeen seen, IntPtr extra);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr window, int which);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr window, int which, IntPtr value);
        [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr window);
        [DllImport("user32.dll")] public static extern IntPtr GetFocus();
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
        [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
        [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr window, int id);
        [DllImport("winmm.dll")] static extern uint waveOutGetNumDevs();
        [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX status);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr security, string? name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits, int size);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibrary(string name);
        [DllImport("WinHvPlatform.dll")] static extern int WHvGetCapability(int code, out int value, uint size, out uint written);

        /// <summary>The memory of this computer, in megabytes.</summary>
        public static long Memory
        {
            get
            {
                var status = new MEMORYSTATUSEX { dwLength = Marshal.SizeOf(typeof(MEMORYSTATUSEX)) };
                return GlobalMemoryStatusEx(ref status) ? (long)(status.ullTotalPhys >> 20) : 8192;
            }
        }

        /// <summary>Whether this computer has anything to play sound on.</summary>
        public static bool HasSound => waveOutGetNumDevs() > 0;

        /// <summary>Whether Windows has its part for virtual machines turned on at all: the file comes with it.</summary>
        public static bool HasHypervisorPlatform => LoadLibrary("WinHvPlatform.dll") != IntPtr.Zero;

        /// <summary>Whether it also works: the processor's help has to be on, and Windows started with it.</summary>
        public static bool HypervisorWorks
        {
            get
            {
                if (!HasHypervisorPlatform) return false;
                try
                {
                    return WHvGetCapability(0 /* hypervisor present */, out var present, 4, out _) == 0 && present != 0;
                }
                catch (Exception missing) when (missing is DllNotFoundException or EntryPointNotFoundException)
                {
                    return false;
                }
            }
        }

        /// <summary>The window that a program opened by itself, or zero while there is none.</summary>
        public static IntPtr WindowOf(int process)
        {
            var found = IntPtr.Zero;
            EnumWindows((window, _) =>
            {
                GetWindowThreadProcessId(window, out var owner);
                if (owner != process || !IsWindowVisible(window)) return true;
                var kind = new StringBuilder(256);
                GetClassName(window, kind, kind.Capacity);
                // SDL names its windows so. A console or a helper window is not the screen.
                if (!kind.ToString().StartsWith("SDL", StringComparison.Ordinal)) return true;
                found = window;
                return false;
            }, IntPtr.Zero);
            return found;
        }

        /// <summary>Makes another program's window a part of ours: no frame of its own, and inside `parent`.</summary>
        public static void Adopt(IntPtr child, IntPtr parent, int width, int height)
        {
            var style = GetWindowLongPtr(child, GWL_STYLE).ToInt64();
            style = style & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX) | WS_CHILD;
            SetWindowLongPtr(child, GWL_STYLE, new IntPtr(style));
            if (SetParent(child, parent) == IntPtr.Zero) throw new Win32Exception();
            SetWindowPos(child, IntPtr.Zero, 0, 0, width, height, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        }

        public static void Fit(IntPtr child, int width, int height) =>
            SetWindowPos(child, IntPtr.Zero, 0, 0, width, height, SWP_NOZORDER | SWP_NOACTIVATE);

        /// <summary>What runs in it ends when this program ends in any way: no virtual machine may go on where nobody sees it.</summary>
        public sealed class Job : IDisposable
        {
            readonly IntPtr handle;

            public Job()
            {
                handle = CreateJobObject(IntPtr.Zero, null);
                var limits = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION { LimitFlags = 0x2000 /* end all when the job is closed */ };
                if (handle == IntPtr.Zero || !SetInformationJobObject(handle, 9, ref limits, Marshal.SizeOf(limits))) throw new Win32Exception();
            }

            public void Add(Process process)
            {
                if (!AssignProcessToJobObject(handle, process.Handle)) throw new Win32Exception();
            }

            public void Dispose() => CloseHandle(handle);
        }
    }
}
