using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;

namespace SwarmOS.Window;

/// <summary>
/// QEMU, which is the virtual machine. It travels inside this program as engine.zip (engine.sh makes it from MSYS2's packages)
/// and is unpacked once into the person's own folder.
/// </summary>
sealed class Engine
{
    public string Folder { get; }
    public string Machine => Path.Combine(Folder, "qemu-system-x86_64.exe");
    public string Images => Path.Combine(Folder, "qemu-img.exe");
    public string Firmware => Path.Combine(Folder, "share");

    Engine(string folder) => Folder = folder;

    public static Engine Find()
    {
        // For trying a build that carries none.
        if (Environment.GetEnvironmentVariable("SWARMOS_ENGINE") is { Length: > 0 } given) return new Engine(Path.GetFullPath(given));

        var all = Path.Combine(Program.Home, "engine");
        // Every build has another number, so a newer program brings its own engine along.
        var folder = Path.Combine(all, typeof(Engine).Module.ModuleVersionId.ToString("N"));
        var engine = new Engine(folder);
        if (File.Exists(Path.Combine(folder, "unpacked"))) return engine;

        using var packed = Assembly.GetExecutingAssembly().GetManifestResourceStream("engine")
            ?? throw new InvalidOperationException("This build of SwarmOS carries no virtual machine.");
        if (Directory.Exists(all)) Directory.Delete(all, true);
        Directory.CreateDirectory(folder);
        var root = Path.GetFullPath(folder) + Path.DirectorySeparatorChar;
        using (var zip = new ZipArchive(packed, ZipArchiveMode.Read))
        {
            foreach (var entry in zip.Entries.Where(entry => entry.Name != ""))
            {
                var file = Path.GetFullPath(Path.Combine(folder, entry.FullName));
                if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException(entry.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                using var from = entry.Open();
                using var to = File.Create(file);
                from.CopyTo(to);
            }
        }
        // Last, so that an engine that was cut off while unpacking is unpacked again.
        File.WriteAllText(Path.Combine(folder, "unpacked"), "");
        Program.Note($"engine unpacked to {folder}");
        return engine;
    }

    /// <summary>Runs one of its tools to the end. Returns what it said when it failed, or null.</summary>
    public string? Run(string file, string arguments)
    {
        var start = new ProcessStartInfo(file, arguments)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, RedirectStandardOutput = true, WorkingDirectory = Folder
        };
        using var tool = Process.Start(start)!;
        tool.OutputDataReceived += (_, _) => { };
        tool.BeginOutputReadLine();
        var said = tool.StandardError.ReadToEnd();
        tool.WaitForExit();
        return tool.ExitCode == 0 ? null : $"{Path.GetFileName(file)} ended with {tool.ExitCode}: {said.Trim()}";
    }
}
