using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace SwarmOS;

/// <summary>
/// The programs installed on this computer, for the menu: what has a shortcut in Windows' own start menu. Windows' own apps
/// have none, which is as well, because they only ever show on Windows' desktop.
/// </summary>
static class Programs
{
    public sealed class Entry(string name, string group, string file, string arguments, string folder)
    {
        /// <summary>The folder the shortcut starts it in, or "" for the program's own.</summary>
        public string Folder => folder;
        public string Name => name;
        /// <summary>The folder it is in there, or "" for none.</summary>
        public string Group => group;
        public string File => file;
        public string Arguments => arguments;
    }

    static readonly Regex Beside = new("uninstall|remove|read ?me|help|manual|documentation|licen[cs]e|website|release notes|what's new|changelog",
        RegexOptions.IgnoreCase);
    static readonly string[] OfWindows = ["Startup", "Administrative Tools", "Accessibility", "Accessories", "System Tools", "Maintenance"];
    /// <summary>SwarmOS itself: it is open already. Under its names for Intel and for ARM, the ones it had before
    /// SwarmOS.exe became the whole SwarmOS in a window (os/window), and that one, which belongs to SwarmOS too.</summary>
    static readonly string[] Own = ["SwarmOS-Overlay.exe", "SwarmOS-Overlay-arm64.exe", "SwarmOS.exe", "SwarmOS-arm64.exe"];

    /// <summary>By name. Takes a moment, so ask once.</summary>
    public static List<Entry> Find()
    {
        var found = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
        object? shell = null;
        try
        {
            var kind = Type.GetTypeFromProgID("WScript.Shell");
            if (kind is null) return [];
            shell = Activator.CreateInstance(kind);
            foreach (var menu in new[] { Environment.SpecialFolder.Programs, Environment.SpecialFolder.CommonPrograms })
            {
                var root = Environment.GetFolderPath(menu);
                if (root == "" || !Directory.Exists(root)) continue;
                foreach (var shortcut in Shortcuts(root))
                {
                    var name = Path.GetFileNameWithoutExtension(shortcut);
                    var group = Path.GetDirectoryName(shortcut)!.Substring(root.Length).Trim('\\');
                    var top = group.Split('\\')[0];
                    if (Beside.IsMatch(name) || OfWindows.Contains(top, StringComparer.OrdinalIgnoreCase) || top.StartsWith("Windows ")) continue;
                    var (file, arguments, folder) = Read(shell!, shortcut);
                    var program = Path.GetFileName(file);
                    if (!file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(file)
                        || Own.Contains(program, StringComparer.OrdinalIgnoreCase) || program.Equals("Swarm Browser.exe", StringComparison.OrdinalIgnoreCase)) continue;
                    // The person's own shortcut comes first and stands for the same one in the menu for everybody.
                    if (!found.ContainsKey($"{file}|{arguments}")) found[$"{file}|{arguments}"] = new Entry(name, group, file, arguments, folder);
                }
            }
        }
        catch (Exception closed) when (closed is COMException or TargetInvocationException or IOException or UnauthorizedAccessException or InvalidCastException)
        {
            // What was found so far is shown.
        }
        finally
        {
            if (shell is not null) Marshal.ReleaseComObject(shell);
        }
        return [.. found.Values.OrderBy(entry => entry.Name, StringComparer.CurrentCultureIgnoreCase)];
    }

    /// <summary>What a shortcut points to, the words it starts that with, and the folder it starts it in. All empty when it
    /// can't be read, as with the shortcuts to Windows' own apps, which name no file.</summary>
    public static (string File, string Arguments, string Folder) Target(string shortcut)
    {
        object? shell = null;
        try
        {
            var kind = Type.GetTypeFromProgID("WScript.Shell");
            if (kind is null) return ("", "", "");
            shell = Activator.CreateInstance(kind);
            return Read(shell!, shortcut);
        }
        catch (Exception closed) when (closed is COMException or TargetInvocationException or IOException or UnauthorizedAccessException or InvalidCastException)
        {
            return ("", "", "");
        }
        finally
        {
            if (shell is not null) Marshal.ReleaseComObject(shell);
        }
    }

    static (string File, string Arguments, string Folder) Read(object shell, string shortcut)
    {
        var link = Ask(shell, "CreateShortcut", BindingFlags.InvokeMethod, shortcut);
        if (link is null) return ("", "", "");
        try
        {
            return (Ask(link, "TargetPath", BindingFlags.GetProperty) as string ?? "", Ask(link, "Arguments", BindingFlags.GetProperty) as string ?? "",
                Environment.ExpandEnvironmentVariables(Ask(link, "WorkingDirectory", BindingFlags.GetProperty) as string ?? ""));
        }
        finally
        {
            Marshal.ReleaseComObject(link);
        }
    }

    static IEnumerable<string> Shortcuts(string folder)
    {
        string[] here, below;
        try
        {
            here = Directory.GetFiles(folder, "*.lnk");
            below = Directory.GetDirectories(folder);
        }
        catch (Exception closed) when (closed is IOException or UnauthorizedAccessException)
        {
            yield break;
        }
        foreach (var shortcut in here) yield return shortcut;
        foreach (var inner in below)
            foreach (var shortcut in Shortcuts(inner)) yield return shortcut;
    }

    static object? Ask(object from, string what, BindingFlags how, params object[] with) =>
        from.GetType().InvokeMember(what, how, null, from, with);
}
