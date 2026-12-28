using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

namespace SwarmOS.Window;

/// <summary>
/// The virtual machine: QEMU with the disk of SwarmOS. It is spoken to over its own input and output (QMP), and shows its screen
/// on a socket that is a file in SwarmOS's folder. So there is no port on the network, and nothing that another person on this
/// computer could reach.
/// </summary>
sealed class Machine : IDisposable
{
    readonly Engine engine;
    readonly bool fast;
    readonly Native.Job job = new();
    readonly StringBuilder complaints = new();
    readonly Stopwatch running = new();
    readonly Queue<string> waiting = new();
    readonly Stopwatch asked = new();
    Process? process;
    bool shutDown;

    /// <summary>What the machine reports, by QMP's names: SHUTDOWN, RESET, SUSPEND, WAKEUP, STOP, RESUME. REST is ours: SwarmOS asks to rest. Raised on another thread.</summary>
    public event Action<string>? Happened;

    /// <summary>Raised on another thread when QEMU has ended.</summary>
    public event Action? Gone;

    public Machine(Engine engine, bool fast)
    {
        this.engine = engine;
        this.fast = fast;
    }

    public bool Fast => fast;
    public int Id => process?.Id ?? 0;
    public bool HasEnded => process is null || process.HasExited;
    public string Ended { get; private set; } = "not started";

    /// <summary>Why it could not start, when it ended before SwarmOS was up without being asked to.</summary>
    public string? Failed { get; private set; }

    /// <summary>Starts it with a screen of this size.</summary>
    public void Start(Size screen)
    {
        // Half of what the computer has, so that Windows keeps the other half.
        var memory = Math.Max(2048, Math.Min(8192, Native.Memory / 2));
        var processors = Math.Max(1, Math.Min(8, Environment.ProcessorCount / 2));
        var arguments = new List<string>
        {
            "-name", "SwarmOS", "-machine", "q35", "-m", $"{memory}", "-smp", $"{processors}",
            // SwarmOS knows by this name that it is in a window (os/files/usr/lib/swarmos/window).
            "-smbios", "type=1,manufacturer=Swarm Space,product=SwarmOS window",
            "-drive", $"if=virtio,format=qcow2,cache=writeback,file={Disk.Path.Replace(",", ",,")}",
            "-vga", "none", "-device", $"virtio-vga,xres={screen.Width},yres={screen.Height}",
            // QEMU opens no window of its own: on Windows that one stops answering. It offers its screen on a socket that is a
            // file in SwarmOS's folder, where it stands (below), and this program draws it (Screen.cs).
            "-display", "none", "-vnc", $"unix:{Link.Name}",
            "-device", "qemu-xhci", "-device", "usb-tablet",
            // A computer with nothing to play sound on has no sound here either, and QEMU would refuse to start with one.
            "-audiodev", Native.HasSound ? "dsound,id=sound" : "none,id=sound", "-device", "ich9-intel-hda", "-device", "hda-duplex,audiodev=sound",
            "-nic", "user,model=virtio-net-pci",
            "-device", "virtio-rng-pci",
            "-rtc", "base=utc",
            // A door that leads nowhere. SwarmOS opens it to say "let me rest", and QEMU tells us (Hear).
            "-device", "virtio-serial-pci", "-chardev", "null,id=nothing", "-device", "virtserialport,id=rest,chardev=nothing,name=swarmos.rest",
            "-serial", "none", "-parallel", "none", "-monitor", "none",
            "-chardev", "stdio,id=control,signal=off", "-object", "monitor-qmp,id=monitor,chardev=control",
            "-L", engine.Firmware, "-no-user-config"
        };
        // In software the processor is made up. Its newest instructions crash Chromium's drawing, so it is an older one (os/test/boot.sh).
        arguments.AddRange(fast ? ["-accel", "whpx", "-cpu", "host"] : ["-accel", "tcg,thread=multi", "-cpu", "Nehalem"]);

        var start = new ProcessStartInfo(engine.Machine, string.Join(" ", arguments.Select(one => one.Contains(' ') ? $"\"{one}\"" : one)))
        {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Program.Home,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        Program.Note($"machine: {start.Arguments}");
        // One left behind by a start that was cut off would be in the way of the new one.
        File.Delete(Path.Combine(Program.Home, Link.Name));
        process = new Process { StartInfo = start, EnableRaisingEvents = true };
        process.OutputDataReceived += (_, line) => Hear(line.Data);
        process.ErrorDataReceived += (_, line) =>
        {
            if (string.IsNullOrWhiteSpace(line.Data)) return;
            Program.Note($"qemu: {line.Data}");
            // It begins every line with where it is, which tells a person nothing.
            var said = line.Data.StartsWith(engine.Machine, StringComparison.OrdinalIgnoreCase) ? line.Data.Substring(engine.Machine.Length).TrimStart(':', ' ') : line.Data;
            lock (complaints) if (complaints.Length < 2000 && !said.Contains("warning:")) complaints.AppendLine(said);
        };
        process.Exited += (_, _) =>
        {
            Ended = $"with {process.ExitCode} after {running.Elapsed.TotalSeconds:N0} s";
            Program.Note($"machine ended {Ended}");
            if (!shutDown && process.ExitCode != 0)
            {
                lock (complaints) Failed = complaints.Length > 0 ? complaints.ToString().Trim() : $"The virtual machine ended by itself ({process.ExitCode}).";
            }
            Gone?.Invoke();
        };
        process.Start();
        running.Start();
        job.Add(process);
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
    }

    /// <summary>What QEMU says: its greeting, answers and events, one on each line.</summary>
    void Hear(string? line)
    {
        if (string.IsNullOrWhiteSpace(line)) return;
        Dictionary<string, object>? said;
        try
        {
            said = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(line);
        }
        catch (Exception unread) when (unread is ArgumentException or InvalidOperationException)
        {
            return;
        }
        if (said is null) return;
        if (said.ContainsKey("QMP")) Say("qmp_capabilities");
        if (said.TryGetValue("error", out var error)) Program.Note($"machine refused: {new JavaScriptSerializer().Serialize(error)}");
        if (said.ContainsKey("error") || said.ContainsKey("return")) Answered();
        if (!said.TryGetValue("event", out var name) || name is not string happened) return;
        if (happened == "VSERPORT_CHANGE")
        {
            // SwarmOS opened the door that says "let me rest" (os/files/usr/lib/swarmos/window). Its closing says nothing.
            if (said.TryGetValue("data", out var about) && about is Dictionary<string, object> door
                && door.TryGetValue("id", out var which) && which as string == "rest" && door.TryGetValue("open", out var open) && open is true) happened = "REST";
            else return;
        }
        Program.Note($"machine: {happened}");
        if (happened == "SHUTDOWN") shutDown = true;
        Happened?.Invoke(happened);
    }

    /// <summary>
    /// A command without arguments: system_powerdown, system_wakeup, system_reset, stop, cont, quit. One at a time, the next
    /// after QEMU answered the one before: on Windows it drops what is written to it while it is busy with a command, and
    /// what is left of two commands is neither.
    /// </summary>
    public void Say(string command)
    {
        if (process is null || process.HasExited) return;
        if (command == "quit") shutDown = true;
        lock (waiting)
        {
            // An answer that never came must not hold up everything after it.
            if (waiting.Count > 0 && asked.Elapsed.TotalSeconds > 5) waiting.Clear();
            // Asked twice in a row is asked once.
            if (waiting.Count > 0 && waiting.Last() == command) return;
            waiting.Enqueue(command);
            if (waiting.Count == 1) Write(command);
        }
    }

    /// <summary>QEMU answered the command in front: the next one goes.</summary>
    void Answered()
    {
        lock (waiting)
        {
            if (waiting.Count > 0) waiting.Dequeue();
            if (waiting.Count > 0) Write(waiting.Peek());
        }
    }

    void Write(string command)
    {
        asked.Restart();
        try
        {
            process!.StandardInput.Write($"{{\"execute\":\"{command}\"}}\n");
            process.StandardInput.Flush();
        }
        catch (Exception gone) when (gone is IOException or InvalidOperationException or ObjectDisposedException) { /* it just ended */ }
    }

    public void Dispose()
    {
        // Whatever is left of it ends with the job.
        job.Dispose();
        process?.Dispose();
    }
}
