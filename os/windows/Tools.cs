using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

namespace SwarmOS;

/// <summary>
/// The tools of the menu: files, a calculator, a text editor, a look at a picture, and the welcome. Windows has its own, but most
/// of those are apps that only ever show on Windows' own desktop, so SwarmOS brings these. Each runs as a program of its own
/// (SwarmOS-Overlay.exe --tool ...), so that a mistake in one can't take the bar along.
/// </summary>
static class Tools
{
    public const string Files = "files", Calculator = "calculator", Editor = "editor", Picture = "picture", Welcome = "welcome";

    public static readonly string[] Pictures = [".png", ".jpg", ".jpeg", ".gif", ".bmp"];
    public static readonly string[] Texts = [".txt", ".md", ".log", ".ini", ".csv", ".json", ".xml", ".cfg", ".conf", ".yml", ".yaml"];

    public static int Run(string tool, string? about)
    {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, wrong) => Program.Tell(wrong.Exception.Message);
        try
        {
            using Form? window = tool switch
            {
                Files => new FilesWindow(about),
                Calculator => new CalculatorWindow(),
                Editor => new EditorWindow(about),
                Picture when about is not null => new PictureWindow(about),
                Welcome => new WelcomeWindow(),
                _ => null
            };
            if (window is null) return 1;
            Application.Run(window);
            return 0;
        }
        catch (Exception wrong) when (wrong is IOException or UnauthorizedAccessException or ArgumentException or Win32Exception or ExternalException)
        {
            Program.Tell(wrong.Message);
            return 1;
        }
    }

    /// <summary>
    /// Opens a tool, with a file or folder if it is about one. What a tool opens is in the bar's job like the tool itself, so all
    /// of it ends with SwarmOS.
    /// </summary>
    public static void Open(string tool, string? about = null, Native.Job? job = null)
    {
        // A \ before the closing " would be read as a part of the name.
        var words = about is null ? "" : $" \"{about}{(about.EndsWith("\\") ? "\\" : "")}\"";
        using (Native.Start(Application.ExecutablePath, $"--tool {tool}{words}", job: job)) { }
    }

    /// <summary>Whether the welcome has yet to be shown on this computer. Asking marks it as shown.</summary>
    public static bool FirstTime()
    {
        var seen = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Program.Name, "welcomed");
        try
        {
            if (File.Exists(seen)) return false;
            Directory.CreateDirectory(Path.GetDirectoryName(seen)!);
            File.WriteAllText(seen, "");
            return true;
        }
        catch (Exception unwritten) when (unwritten is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }
}

/// <summary>What Windows' shell offers to the tools.</summary>
static class Shell
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct SHFILEINFO
    {
        public IntPtr hIcon;
        public int iIcon, dwAttributes;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szDisplayName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string szTypeName;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct SHFILEOPSTRUCT
    {
        public IntPtr hwnd;
        public uint wFunc;
        public string pFrom;
        public string? pTo;
        public ushort fFlags;
        public bool fAnyOperationsAborted;
        public IntPtr hNameMappings;
        public string? lpszProgressTitle;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SHGetFileInfo(string path, int attributes, ref SHFILEINFO info, int size, int flags);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperation(ref SHFILEOPSTRUCT what);
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int StrCmpLogicalW(string one, string other);
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
    static extern int AssocQueryString(int flags, int what, string kind, string? verb, StringBuilder text, ref int size);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    [DllImport("uxtheme.dll", CharSet = CharSet.Unicode)] static extern int SetWindowTheme(IntPtr window, string? app, string? ids);

    public const uint Move = 1, Copy = 2, Delete = 3;

    /// <summary>As Windows' own file windows sort: "2" before "10".</summary>
    public static int ByName(string one, string other) => StrCmpLogicalW(one, other);

    /// <summary>The small picture Windows has for a file or folder. With `byKind` the file itself is not looked at, only its ending.</summary>
    public static Icon? IconOf(string path, bool folder, bool byKind)
    {
        var info = new SHFILEINFO();
        var found = SHGetFileInfo(path, folder ? 0x10 : 0x80, ref info, Marshal.SizeOf(typeof(SHFILEINFO)), 0x100 | 0x1 | (byKind ? 0x10 : 0));
        if (found == IntPtr.Zero || info.hIcon == IntPtr.Zero) return null;
        try
        {
            using var icon = Icon.FromHandle(info.hIcon);
            return (Icon)icon.Clone();
        }
        finally
        {
            DestroyIcon(info.hIcon);
        }
    }

    /// <summary>
    /// Moves, copies or deletes files the way Windows does it, with its own questions and its bin. False when it was stopped or
    /// could not be done.
    /// </summary>
    public static bool Do(IWin32Window owner, uint what, IEnumerable<string> files, string? to = null, bool newNames = false)
    {
        var work = new SHFILEOPSTRUCT
        {
            hwnd = owner.Handle, wFunc = what, pFrom = string.Join("\0", files) + "\0\0", pTo = to is null ? null : to + "\0\0",
            fFlags = (ushort)(0x40 /* into the bin, and undone with Ctrl+Z */ | (newNames ? 0x8 : 0))
        };
        return SHFileOperation(ref work) == 0 && !work.fAnyOperationsAborted;
    }

    /// <summary>
    /// The program that Windows opens files of this ending with, or null when that is one of Windows' apps or nothing at all.
    /// Those apps are started by Windows itself, and show on its own desktop only.
    /// </summary>
    public static string? ProgramFor(string ending)
    {
        var size = 1024;
        var file = new StringBuilder(size);
        if (ending == "" || AssocQueryString(0, 2 /* the program */, ending, null, file, ref size) != 0) return null;
        var found = file.ToString();
        return found.IndexOf(@"\WindowsApps\", StringComparison.OrdinalIgnoreCase) >= 0 || !File.Exists(found)
            || Path.GetFileName(found).Equals("OpenWith.exe", StringComparison.OrdinalIgnoreCase) ? null : found;
    }

    /// <summary>
    /// The program for files of this ending, and the words Windows starts it with for this file (as in `"program" "%1"`). Null
    /// as with ProgramFor. Started by us it is a child of ours: on this desktop, and gone with SwarmOS. Left to Windows, some
    /// files are handed to a program that Windows starts itself, on its own desktop.
    /// </summary>
    public static (string Program, string Words)? CommandFor(string ending, string path)
    {
        var program = ProgramFor(ending);
        if (program is null) return null;
        var size = 2048;
        var line = new StringBuilder(size);
        var words = AssocQueryString(0, 1 /* the whole line */, ending, null, line, ref size) == 0 ? line.ToString().Trim() : "";
        // Without the program at its start.
        var end = words.StartsWith("\"") ? words.IndexOf('"', 1) : words.IndexOf(".exe", StringComparison.OrdinalIgnoreCase) + 3;
        words = end < 3 ? "" : words.Substring(end + 1);
        var named = false;
        words = Regex.Replace(words, "\"?%[1LlVv]\"?", _ => { named = true; return $"\"{path}\""; });
        words = Regex.Replace(words, "%[*2-9]", "").Trim();
        return (program, named ? words : $"{words} \"{path}\"".Trim());
    }

    /// <summary>A dark title, and dark scroll bars where Windows has them.</summary>
    public static void Darken(IntPtr window, bool title)
    {
        var on = 1;
        if (title) DwmSetWindowAttribute(window, 20, ref on, 4);
        else SetWindowTheme(window, "DarkMode_Explorer", null);
    }
}

/// <summary>A window in the look of SwarmOS. Sizes are given as on a screen at 100 %.</summary>
class ToolWindow : Form
{
    protected static readonly Color Field = Color.FromArgb(0x1f, 0x23, 0x2c);

    protected ToolWindow(string title, int width, int height)
    {
        Text = title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Segoe UI", 10);
        AutoScaleMode = AutoScaleMode.None;
        BackColor = Desktop.Dark;
        ForeColor = Desktop.Light;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(Scaled(width), Scaled(height));
        KeyPreview = true;
    }

    protected int Scaled(int size) => size * DeviceDpi / 96;

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Shell.Darken(Handle, title: true);
    }

    protected Button Press(string words, Action does, int width = 0)
    {
        var button = new Button
        {
            Text = words, FlatStyle = FlatStyle.Flat, BackColor = Desktop.Lit, ForeColor = Color.White, UseMnemonic = false,
            Width = Scaled(width > 0 ? width : 26 + words.Length * 8), TabStop = false, Margin = new Padding(Scaled(2))
        };
        button.FlatAppearance.BorderColor = Desktop.Lit;
        button.Click += (_, _) => does();
        return button;
    }

    /// <summary>A row of things along the top.</summary>
    protected Panel Row(int height = 42) => new() { Dock = DockStyle.Top, Height = Scaled(height), Padding = new Padding(Scaled(6)) };
}

/// <summary>Files and folders: look around, open, copy, move, rename, delete and make folders.</summary>
sealed class FilesWindow : ToolWindow
{
    sealed class Place(string name, string folder)
    {
        public string Folder => folder;
        public override string ToString() => name;
    }

    readonly ListView list = new()
    {
        Dock = DockStyle.Fill, View = View.Details, FullRowSelect = true, LabelEdit = true, HideSelection = false, BorderStyle = BorderStyle.None,
        BackColor = Desktop.Dark, ForeColor = Desktop.Light, OwnerDraw = true, AllowColumnReorder = false
    };
    readonly ListBox places = new()
    {
        Dock = DockStyle.Left, BorderStyle = BorderStyle.None, BackColor = Field, ForeColor = Desktop.Light, IntegralHeight = false
    };
    readonly TextBox address = new() { Dock = DockStyle.Fill, BackColor = Field, ForeColor = Color.White, BorderStyle = BorderStyle.FixedSingle };
    readonly Label status = new() { Dock = DockStyle.Bottom, ForeColor = Desktop.Light, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true };
    readonly ImageList icons = new() { ColorDepth = ColorDepth.Depth32Bit, ImageSize = SystemInformation.SmallIconSize };
    readonly Dictionary<string, int> iconOf = new(StringComparer.OrdinalIgnoreCase);
    readonly Stack<string> before = new();
    readonly FileSystemWatcher watcher = new() { NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.Size | NotifyFilters.LastWrite };
    readonly System.Windows.Forms.Timer again = new() { Interval = 400 };
    string folder = "";

    public FilesWindow(string? start) : base("Files", 860, 540)
    {
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        foreach (var (name, where) in new[]
        {
            ("Home", home), ("Desktop", Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)),
            ("Documents", Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)), ("Downloads", Path.Combine(home, "Downloads")),
            ("Pictures", Environment.GetFolderPath(Environment.SpecialFolder.MyPictures)), ("Music", Environment.GetFolderPath(Environment.SpecialFolder.MyMusic)),
            ("Videos", Environment.GetFolderPath(Environment.SpecialFolder.MyVideos))
        })
        {
            if (where != "" && Directory.Exists(where)) places.Items.Add(new Place(name, where));
        }
        foreach (var drive in DriveInfo.GetDrives())
        {
            try
            {
                if (drive.IsReady) places.Items.Add(new Place(drive.VolumeLabel == "" ? drive.Name : $"{drive.VolumeLabel} ({drive.Name.TrimEnd('\\')})", drive.Name));
            }
            catch (Exception away) when (away is IOException or UnauthorizedAccessException) { /* a drive that was just taken out */ }
        }
        places.Width = Scaled(170);
        places.ItemHeight = Scaled(24);
        places.SelectedIndexChanged += (_, _) =>
        {
            if (places.SelectedItem is Place place && place.Folder != folder) Go(place.Folder);
        };

        list.SmallImageList = icons;
        list.Columns.Add("Name", Scaled(360));
        list.Columns.Add("Changed", Scaled(150));
        list.Columns.Add("Size", Scaled(100), HorizontalAlignment.Right);
        list.DrawColumnHeader += (_, header) =>
        {
            using var back = new SolidBrush(Field);
            header.Graphics.FillRectangle(back, header.Bounds);
            var words = Rectangle.Inflate(header.Bounds, -Scaled(6), 0);
            TextRenderer.DrawText(header.Graphics, header.Header.Text, Font, words, Desktop.Light,
                TextFormatFlags.VerticalCenter | (header.Header.TextAlign == HorizontalAlignment.Right ? TextFormatFlags.Right : TextFormatFlags.Left));
        };
        list.DrawItem += (_, item) => item.DrawDefault = true;
        list.DrawSubItem += (_, item) => item.DrawDefault = true;
        list.ItemActivate += (_, _) => OpenChosen();
        list.BeforeLabelEdit += (_, _) => naming = true;
        list.AfterLabelEdit += Renamed;
        list.KeyDown += Pressed;
        list.HandleCreated += (_, _) => Shell.Darken(list.Handle, title: false);
        list.ContextMenuStrip = RightClickMenu();

        address.KeyDown += (_, key) =>
        {
            if (key.KeyCode != Keys.Enter) return;
            key.SuppressKeyPress = true;
            Go(Environment.ExpandEnvironmentVariables(address.Text.Trim().Trim('"')));
        };
        var row = Row();
        var back = Press("\u2190", Back, 40);
        var up = Press("\u2191", Up, 40);
        var make = Press("New folder", NewFolder, 110);
        back.Dock = up.Dock = DockStyle.Left;
        make.Dock = DockStyle.Right;
        var between = new Panel { Dock = DockStyle.Fill, Padding = new Padding(Scaled(8), Scaled(2), Scaled(8), 0) };
        between.Controls.Add(address);
        row.Controls.AddRange([between, up, back, make]);
        status.Height = Scaled(26);
        status.Padding = new Padding(Scaled(6), 0, 0, 0);
        // The last one added takes its side first.
        Controls.AddRange([list, places, row, status]);

        watcher.SynchronizingObject = this;
        watcher.Created += (_, _) => Soon();
        watcher.Deleted += (_, _) => Soon();
        watcher.Renamed += (_, _) => Soon();
        watcher.Changed += (_, _) => Soon();
        again.Tick += (_, _) =>
        {
            again.Stop();
            // Not while a name is being typed: the line would be taken away under the person's hands.
            if (!naming) Go(folder, remember: false);
        };
        Go(start is not null && Directory.Exists(start) ? start : home);
        if (folder == "") Go(Path.GetPathRoot(Environment.SystemDirectory) ?? @"C:\");
    }

    /// <summary>A name is being typed in the list.</summary>
    bool naming;

    void Soon()
    {
        again.Stop();
        again.Start();
    }

    ContextMenuStrip RightClickMenu()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open", null, (_, _) => OpenChosen());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Cut", null, (_, _) => Take(cut: true));
        menu.Items.Add("Copy", null, (_, _) => Take(cut: false));
        menu.Items.Add("Paste", null, (_, _) => Paste());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Rename", null, (_, _) => Rename());
        menu.Items.Add("Delete", null, (_, _) => Delete());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("New folder", null, (_, _) => NewFolder());
        menu.Items.Add("Look again", null, (_, _) => Go(folder, remember: false));
        menu.Opening += (_, _) =>
        {
            var some = list.SelectedItems.Count > 0;
            foreach (var name in new[] { "Open", "Cut", "Copy", "Rename", "Delete" })
                menu.Items.Cast<ToolStripItem>().First(item => item.Text == name).Enabled = some;
            menu.Items.Cast<ToolStripItem>().First(item => item.Text == "Paste").Enabled = Clipboard.ContainsFileDropList();
        };
        return menu;
    }

    void Pressed(object? sender, KeyEventArgs key)
    {
        var done = true;
        if (key.KeyCode == Keys.Back || key.Alt && key.KeyCode == Keys.Up) Up();
        else if (key.Alt && key.KeyCode == Keys.Left) Back();
        else if (key.KeyCode == Keys.F2) Rename();
        else if (key.KeyCode == Keys.F5) Go(folder, remember: false);
        else if (key.KeyCode == Keys.Delete) Delete();
        else if (key.Control && key.KeyCode == Keys.C) Take(cut: false);
        else if (key.Control && key.KeyCode == Keys.X) Take(cut: true);
        else if (key.Control && key.KeyCode == Keys.V) Paste();
        else if (key.Control && key.KeyCode == Keys.A) foreach (ListViewItem item in list.Items) item.Selected = true;
        else done = false;
        if (done) key.SuppressKeyPress = true;
    }

    List<string> Chosen => [.. list.SelectedItems.Cast<ListViewItem>().Select(item => (string)item.Tag)];

    void Say(string words) => status.Text = words;

    /// <summary>Shows a folder. One that can't be read leaves the window where it is, and says why.</summary>
    void Go(string to, bool remember = true)
    {
        List<FileSystemInfo> found;
        try
        {
            var info = new DirectoryInfo(to);
            found = [.. info.EnumerateFileSystemInfos().Where(one => (one.Attributes & (FileAttributes.Hidden | FileAttributes.System)) == 0)];
            to = info.FullName;
        }
        catch (Exception closed) when (closed is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException
            or System.Security.SecurityException)
        {
            Say($"{to} can't be opened here: {closed.Message}");
            address.Text = folder;
            return;
        }
        if (remember && folder != "" && folder != to) before.Push(folder);
        var chosen = folder == to ? new HashSet<string>(Chosen, StringComparer.OrdinalIgnoreCase) : [];
        folder = to;
        found.Sort((one, other) => one is DirectoryInfo != other is DirectoryInfo ? (one is DirectoryInfo ? -1 : 1) : Shell.ByName(one.Name, other.Name));

        // Every program has a picture of its own, which takes a moment to fetch. In a folder full of them the kind has to do.
        var own = found.Count < 400;
        list.BeginUpdate();
        list.Items.Clear();
        foreach (var one in found)
        {
            var item = new ListViewItem(one.Name, PictureOf(one, own)) { Tag = one.FullName };
            item.SubItems.Add(one.LastWriteTime.ToString("g"));
            item.SubItems.Add(one is FileInfo file ? Bytes(file.Length) : "");
            item.Selected = chosen.Contains(one.FullName);
            list.Items.Add(item);
        }
        list.EndUpdate();
        address.Text = folder;
        Text = $"{(Path.GetFileName(folder.TrimEnd('\\')) is { Length: > 0 } name ? name : folder)} - Files";
        Say(found.Count == 0 ? "This folder is empty" : $"{found.Count} here");
        places.SelectedItem = places.Items.Cast<Place>().FirstOrDefault(place => place.Folder.TrimEnd('\\').Equals(folder.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase));
        try
        {
            watcher.EnableRaisingEvents = false;
            watcher.Path = folder;
            watcher.EnableRaisingEvents = true;
        }
        catch (Exception unwatched) when (unwatched is IOException or ArgumentException or UnauthorizedAccessException) { /* then F5 looks again */ }
    }

    int PictureOf(FileSystemInfo one, bool own)
    {
        var folder = one is DirectoryInfo;
        var ending = one.Extension.ToLowerInvariant();
        var byKind = folder || !own || ending is not (".exe" or ".lnk" or ".ico" or "");
        var key = folder ? "\\" : byKind ? ending : one.FullName;
        if (iconOf.TryGetValue(key, out var index)) return index;
        using var icon = Shell.IconOf(byKind ? (folder ? "folder" : "file" + ending) : one.FullName, folder, byKind);
        if (icon is null) return iconOf[key] = -1;
        icons.Images.Add(icon);
        return iconOf[key] = icons.Images.Count - 1;
    }

    static string Bytes(long bytes) => bytes < 1024 ? $"{bytes} B" : bytes < 1024 * 1024 ? $"{bytes / 1024.0:0.#} KB"
        : bytes < 1024L * 1024 * 1024 ? $"{bytes / 1024.0 / 1024:0.#} MB" : $"{bytes / 1024.0 / 1024 / 1024:0.##} GB";

    void Up()
    {
        if (Path.GetDirectoryName(folder.TrimEnd('\\')) is { Length: > 0 } above) Go(above);
    }

    void Back()
    {
        if (before.Count > 0) Go(before.Pop(), remember: false);
    }

    void OpenChosen()
    {
        foreach (var path in Chosen.Take(8))
        {
            if (Directory.Exists(path))
            {
                Go(path);
                return;
            }
            OpenFile(path);
        }
    }

    void OpenFile(string path)
    {
        var ending = Path.GetExtension(path).ToLowerInvariant();
        try
        {
            if (ending == ".lnk")
            {
                // A shortcut is opened as what it points to. Left to Windows, one to a folder or to one of Windows' own apps
                // would open on Windows' desktop, where nobody sees it from here.
                var (file, arguments, startsIn) = Programs.Target(path);
                if (Directory.Exists(file)) Go(file);
                else if (file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(file)) using (Native.Start(file, arguments, folder: startsIn)) { }
                else if (File.Exists(file) && !file.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase)) OpenFile(file);
                else InWindows(path);
            }
            else if (Tools.Pictures.Contains(ending)) Tools.Open(Tools.Picture, path);
            else if (Tools.Texts.Contains(ending)) Tools.Open(Tools.Editor, path);
            // Each of these is started by us and not handed to Windows, so that it is a child of ours: here, and gone with SwarmOS.
            else if (ending == ".exe") using (Native.Start(path, "")) { }
            else if (ending is ".bat" or ".cmd")
                // In the plain console window, as the terminal: Windows 11 would hand a bare one to its Terminal app.
                using (Native.Start(Path.Combine(Environment.SystemDirectory, "conhost.exe"),
                    $"cmd.exe /s /c \"cd /d \"{Path.GetDirectoryName(path)}\" && \"{path}\"\"")) { }
            else if (Shell.CommandFor(ending, path) is { } command) using (Native.Start(command.Program, command.Words)) { }
            else InWindows(path);
        }
        catch (Exception unopened) when (unopened is Win32Exception or IOException or InvalidOperationException)
        {
            Say($"{Path.GetFileName(path)} did not open: {unopened.Message}");
        }
    }

    /// <summary>What only Windows can show is opened there, if the person wants that.</summary>
    void InWindows(string path)
    {
        if (!Program.Ask($"Windows opens {Path.GetFileName(path)} with one of its own apps, and those only show on the Windows desktop.\n\nOpen it there? SwarmOS sleeps meanwhile, and its button in the Windows bar wakes it.")) return;
        using (Process.Start(new ProcessStartInfo(path) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(path) })) { }
        Native.ShowDesktop(Program.Windows);
    }

    void Take(bool cut)
    {
        var chosen = Chosen;
        if (chosen.Count == 0) return;
        var files = new StringCollection();
        files.AddRange([.. chosen]);
        var taken = new DataObject();
        taken.SetFileDropList(files);
        // What other file windows read to know whether it is moved or copied.
        taken.SetData("Preferred DropEffect", new MemoryStream(BitConverter.GetBytes(cut ? 2 : 5)));
        Clipboard.SetDataObject(taken, true);
        Say($"{chosen.Count} {(cut ? "to move" : "to copy")}: paste where {(chosen.Count == 1 ? "it" : "they")} should go");
    }

    void Paste()
    {
        if (!Clipboard.ContainsFileDropList()) return;
        var files = Clipboard.GetFileDropList().Cast<string>().ToList();
        var move = Clipboard.GetData("Preferred DropEffect") is MemoryStream effect && (effect.ReadByte() & 2) != 0;
        var here = files.All(file => string.Equals(Path.GetDirectoryName(file), folder.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase));
        if (move && here) return;
        Shell.Do(this, move ? Shell.Move : Shell.Copy, files, folder, newNames: here);
        if (move) Clipboard.Clear();
        Go(folder, remember: false);
    }

    void Delete()
    {
        var chosen = Chosen;
        if (chosen.Count == 0) return;
        Shell.Do(this, Shell.Delete, chosen);
        Go(folder, remember: false);
    }

    void Rename()
    {
        if (list.SelectedItems.Count != 1) return;
        list.SelectedItems[0].BeginEdit();
    }

    void Renamed(object? sender, LabelEditEventArgs edit)
    {
        naming = false;
        var item = list.Items[edit.Item];
        var from = (string)item.Tag;
        if (string.IsNullOrWhiteSpace(edit.Label) || edit.Label == item.Text) return;
        var to = Path.Combine(folder, edit.Label!.Trim());
        try
        {
            if (Directory.Exists(from)) Directory.Move(from, to);
            else File.Move(from, to);
            item.Tag = to;
        }
        catch (Exception kept) when (kept is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            edit.CancelEdit = true;
            Say($"It keeps its name: {kept.Message}");
        }
        Soon();
    }

    void NewFolder()
    {
        var name = "New folder";
        for (var number = 2; Directory.Exists(Path.Combine(folder, name)) || File.Exists(Path.Combine(folder, name)); number++) name = $"New folder ({number})";
        try
        {
            Directory.CreateDirectory(Path.Combine(folder, name));
        }
        catch (Exception unmade) when (unmade is IOException or UnauthorizedAccessException)
        {
            Say($"No folder can be made here: {unmade.Message}");
            return;
        }
        Go(folder, remember: false);
        if (list.Items.Cast<ListViewItem>().FirstOrDefault(one => one.Text == name) is not { } item) return;
        list.SelectedItems.Clear();
        item.Selected = true;
        item.EnsureVisible();
        list.Focus();
        Rename();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            watcher.Dispose();
            again.Dispose();
            icons.Dispose();
        }
        base.Dispose(disposing);
    }
}

/// <summary>Plain text: open, change, save.</summary>
sealed class EditorWindow : ToolWindow
{
    const string Kinds = "Text|*.txt;*.md;*.log;*.ini;*.csv;*.json;*.xml;*.cfg;*.conf;*.yml;*.yaml|All files|*.*";

    readonly TextBox text = new()
    {
        Multiline = true, AcceptsTab = true, AcceptsReturn = true, ScrollBars = ScrollBars.Vertical, WordWrap = true, MaxLength = 0,
        Dock = DockStyle.Fill, Font = new Font("Consolas", 11), BackColor = Field, ForeColor = Color.White, BorderStyle = BorderStyle.None
    };
    string? file;
    Encoding encoding = new UTF8Encoding(false);
    /// <summary>The file came with the short line ends of Linux, and gets them back.</summary>
    bool shortEnds;
    bool changed;

    public EditorWindow(string? open) : base("Text editor", 820, 560)
    {
        var row = Row();
        foreach (var button in new[] { Press("Save as", () => Save(ask: true), 90), Press("Save", () => Save(ask: false), 70), Press("Open", Open, 70) })
        {
            button.Dock = DockStyle.Left;
            row.Controls.Add(button);
        }
        Controls.AddRange([text, row]);
        text.HandleCreated += (_, _) => Shell.Darken(text.Handle, title: false);
        text.TextChanged += (_, _) =>
        {
            if (changed) return;
            changed = true;
            Title();
        };
        if (open is not null) Read(open);
        Title();
    }

    void Title() => Text = $"{(changed ? "* " : "")}{(file is null ? "New text" : Path.GetFileName(file))} - Text editor";

    protected override void OnKeyDown(KeyEventArgs key)
    {
        base.OnKeyDown(key);
        if (!key.Control) return;
        if (key.KeyCode == Keys.S) Save(ask: key.Shift);
        else if (key.KeyCode == Keys.O) Open();
        else if (key.KeyCode == Keys.A) text.SelectAll();
        else return;
        key.SuppressKeyPress = true;
    }

    void Read(string path)
    {
        try
        {
            if (new FileInfo(path).Length > 8 * 1024 * 1024)
            {
                Program.Tell($"{Path.GetFileName(path)} is too large for this editor.");
                return;
            }
            var bytes = File.ReadAllBytes(path);
            string words;
            // Kept apart from the file that is open until this one is taken: a file that is turned away must change nothing.
            Encoding read;
            try
            {
                // Strictly: a file that is not what it is read as must not be saved back with its letters replaced.
                using var reader = new StreamReader(new MemoryStream(bytes), new UTF8Encoding(false, true), true);
                words = reader.ReadToEnd();
                read = reader.CurrentEncoding is UTF8Encoding
                    ? new UTF8Encoding(bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF)
                    : reader.CurrentEncoding;
            }
            catch (DecoderFallbackException)
            {
                // An older file, in this computer's own encoding. It is saved as it came.
                read = Encoding.Default;
                words = read.GetString(bytes);
            }
            // Saving writes what the field holds. The field shows a text up to its first empty letter only, and a file that
            // does not come out of its encoding as it went in would be saved with letters replaced.
            if (words.IndexOf('\0') >= 0 || !read.GetPreamble().Concat(read.GetBytes(words)).SequenceEqual(bytes))
            {
                Program.Tell($"{Path.GetFileName(path)} is not a text that this editor can show whole, so it is not opened.");
                return;
            }
            encoding = read;
            shortEnds = words.Contains('\n') && !words.Contains("\r\n");
            text.Text = shortEnds ? words.Replace("\n", "\r\n") : words;
            text.Select(0, 0);
            file = path;
            changed = false;
        }
        catch (Exception unread) when (unread is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            Program.Tell($"{Path.GetFileName(path)} can't be read: {unread.Message}");
        }
    }

    void Open()
    {
        if (!Sure()) return;
        using var ask = new OpenFileDialog { Filter = Kinds };
        if (ask.ShowDialog(this) == DialogResult.OK) Read(ask.FileName);
        Title();
    }

    bool Save(bool ask)
    {
        var to = file;
        if (ask || to is null)
        {
            using var where = new SaveFileDialog { Filter = Kinds, FileName = file is null ? "" : Path.GetFileName(file), DefaultExt = "txt" };
            if (where.ShowDialog(this) != DialogResult.OK) return false;
            to = where.FileName;
        }
        var words = shortEnds ? text.Text.Replace("\r\n", "\n") : text.Text;
        var kept = encoding;
        // What is written must read back as what is here. An older file's encoding does not have every letter that can be typed.
        if (kept.GetString(kept.GetBytes(words)) != words)
        {
            var wide = new UTF8Encoding(true);
            if (wide.GetString(wide.GetBytes(words)) != words)
            {
                Program.Tell("Some of what is here is not a letter that any file can keep, so it is not saved. Take it out and save again.");
                return false;
            }
            if (!Program.Ask("Some of these letters can't be kept in the encoding this file came in.\n\nSave it as UTF-8 instead? A very old program may show such a file differently.")) return false;
            kept = wide;
        }
        try
        {
            File.WriteAllText(to, words, kept);
        }
        catch (Exception unwritten) when (unwritten is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            Program.Tell($"It could not be saved: {unwritten.Message}");
            return false;
        }
        encoding = kept;
        file = to;
        changed = false;
        Title();
        return true;
    }

    /// <summary>Whether what is here may go: it is saved, or the person lets it go.</summary>
    bool Sure()
    {
        if (!changed) return true;
        var answer = MessageBox.Show(this, $"Save the changes to {(file is null ? "this text" : Path.GetFileName(file))}?", "Text editor",
            MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
        return answer == DialogResult.No || answer == DialogResult.Yes && Save(ask: false);
    }

    protected override void OnFormClosing(FormClosingEventArgs closing)
    {
        if (!Sure()) closing.Cancel = true;
        base.OnFormClosing(closing);
    }
}

/// <summary>A calculator for the four ways of reckoning.</summary>
sealed class CalculatorWindow : ToolWindow
{
    readonly Label shows = new()
    {
        Dock = DockStyle.Top, TextAlign = ContentAlignment.MiddleRight, Font = new Font("Segoe UI", 22), ForeColor = Color.White, BackColor = Field,
        Text = "0", AutoEllipsis = true
    };
    decimal kept;
    char pending = ' ';
    string typed = "0";
    bool fresh = true;

    public CalculatorWindow() : base("Calculator", 300, 400)
    {
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        shows.Height = Scaled(76);
        shows.Padding = new Padding(0, 0, Scaled(10), 0);
        var keys = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 4, RowCount = 5, Padding = new Padding(Scaled(4)) };
        for (var i = 0; i < 4; i++) keys.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 25));
        for (var i = 0; i < 5; i++) keys.RowStyles.Add(new RowStyle(SizeType.Percent, 20));
        foreach (var key in "C\u00b1%\u00f7789\u00d7456\u2212123+0.\u232b=")
        {
            var button = Press(key.ToString(), () => Key(key));
            button.Dock = DockStyle.Fill;
            button.Font = new Font("Segoe UI", 14);
            if (!char.IsDigit(key) && key != '.') button.BackColor = Field;
            keys.Controls.Add(button);
        }
        Controls.AddRange([keys, shows]);
    }

    protected override void OnKeyPress(KeyPressEventArgs key)
    {
        base.OnKeyPress(key);
        var sign = key.KeyChar switch
        {
            '*' or 'x' => '\u00d7', '/' => '\u00f7', '-' => '\u2212', '\r' => '=', '\b' => '\u232b', ',' => '.', 'c' or (char)27 => 'C', var other => other
        };
        if ("C%\u00f7789\u00d7456\u2212123+0.\u232b=".IndexOf(sign) >= 0) Key(sign);
        key.Handled = true;
    }

    decimal Typed => decimal.Parse(typed, CultureInfo.InvariantCulture);

    void Key(char key)
    {
        try
        {
            if (char.IsDigit(key) || key == '.')
            {
                if (fresh) typed = "0";
                fresh = false;
                if (key == '.' ? !typed.Contains('.') : typed.Length < 20) typed = typed == "0" && key != '.' ? key.ToString() : typed + key;
            }
            else if (key == 'C') (kept, pending, typed, fresh) = (0, ' ', "0", true);
            else if (key == '\u232b') typed = fresh || typed.Length <= 1 || typed.Length == 2 && typed[0] == '-' ? "0" : typed.Substring(0, typed.Length - 1);
            else if (key == '\u00b1') Put(-Typed);
            else if (key == '%') Put(pending is '+' or '\u2212' ? kept * Typed / 100 : Typed / 100);
            else
            {
                if (!fresh || pending == ' ' || key == '=') kept = Reckon(kept, Typed, pending);
                pending = key == '=' ? ' ' : key;
                Put(kept);
                fresh = true;
            }
            shows.Text = typed;
        }
        catch (Exception wrong) when (wrong is DivideByZeroException or OverflowException or FormatException)
        {
            (kept, pending, typed, fresh) = (0, ' ', "0", true);
            shows.Text = wrong is DivideByZeroException ? "Not by zero" : "Too large";
        }
    }

    void Put(decimal number) => typed = Math.Round(number, 12).ToString("0.############", CultureInfo.InvariantCulture);

    static decimal Reckon(decimal one, decimal other, char how) => how switch
    {
        '+' => one + other, '\u2212' => one - other, '\u00d7' => one * other, '\u00f7' => one / other, _ => other
    };
}

/// <summary>A look at a picture. The arrow keys go to the others in its folder.</summary>
sealed class PictureWindow : ToolWindow
{
    readonly PictureBox shows = new() { Dock = DockStyle.Fill, SizeMode = PictureBoxSizeMode.Zoom, BackColor = Desktop.Dark };
    string file;

    public PictureWindow(string file) : base("Picture", 900, 620)
    {
        this.file = file;
        Controls.Add(shows);
        Open(file);
    }

    void Open(string path)
    {
        try
        {
            // Read whole, so that the file is free again at once.
            var picture = Image.FromStream(new MemoryStream(File.ReadAllBytes(path)));
            shows.Image?.Dispose();
            shows.Image = picture;
            file = path;
            Text = $"{Path.GetFileName(path)} - Picture";
        }
        catch (Exception unread) when (unread is IOException or UnauthorizedAccessException or ArgumentException or OutOfMemoryException)
        {
            Text = $"{Path.GetFileName(path)} can't be shown - Picture";
        }
    }

    protected override void OnKeyDown(KeyEventArgs key)
    {
        base.OnKeyDown(key);
        if (key.KeyCode == Keys.Escape) Close();
        if (key.KeyCode is not (Keys.Left or Keys.Right)) return;
        try
        {
            var all = Directory.GetFiles(Path.GetDirectoryName(file)!).Where(one => Tools.Pictures.Contains(Path.GetExtension(one).ToLowerInvariant())).ToList();
            all.Sort(Shell.ByName);
            var at = all.FindIndex(one => one.Equals(file, StringComparison.OrdinalIgnoreCase));
            if (all.Count > 1) Open(all[(at + (key.KeyCode == Keys.Right ? 1 : all.Count - 1)) % all.Count]);
        }
        catch (Exception away) when (away is IOException or UnauthorizedAccessException) { /* the folder is gone: this picture stays */ }
    }
}

/// <summary>Welcome to SWARM: a few pages on what SwarmOS is here and how to find one's way. Every page can be skipped.</summary>
sealed class WelcomeWindow : ToolWindow
{
    static readonly (string title, string words)[] Pages =
    [
        ("Welcome to SwarmOS",
            "SwarmOS is a desktop built around SWARM, the Imagination network.\n\nIt opens Swarm Browser, where your account, your posts, your calls and the 3D world are. On Windows it runs as an app, on a desktop of its own, and leaves Windows as it is.\n\nThese few pages say how to find your way. You can skip them, and find them again in the menu."),
        ("How it differs from a regular system",
            "Your account is a key, not a login. You sign in to SWARM in the browser, and your Recovery Link brings the account back on any computer.\n\nIt keeps to itself. SwarmOS has a desktop of its own. Your Windows desktop, its windows and its settings are not touched, and are back the moment you leave.\n\nNo company in the middle. SWARM connects you to other people directly."),
        ("Finding your way",
            "The Menu button at the left of the bar opens everything:\n\n  \u2022  Swarm Browser\n  \u2022  Tools: files, calculator, terminal, text editor\n  \u2022  Applications: the programs installed on this computer\n  \u2022  Sleep, Restart and Shut down\n\nThe bar shows what is open. Click a window there to bring it forward, and once more to put it away."),
        ("Sleep, Restart and Shut down",
            "Sleep puts SwarmOS to rest and shows Windows. Everything stays open: SwarmOS in the Windows bar wakes it. Ctrl+Alt+Backspace does the same from anywhere.\n\nRestart closes what is open in SwarmOS and opens it again.\n\nShut down closes SwarmOS and what is open in it. Windows is back as you left it.\n\nSome Windows apps, such as Photos, only ever show on the Windows desktop. SwarmOS says so and takes you there.")
    ];

    readonly Label title = new() { Dock = DockStyle.Top, Font = new Font("Segoe UI Semibold", 15), ForeColor = Color.White };
    readonly Label words = new() { Dock = DockStyle.Fill, ForeColor = Desktop.Light };
    readonly Button back, next;
    int page;

    public WelcomeWindow() : base("Welcome to SWARM", 600, 420)
    {
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = MinimizeBox = false;
        // The browser opens at the same moment, and would lie over it.
        TopMost = true;
        Padding = new Padding(Scaled(24), Scaled(18), Scaled(24), Scaled(12));
        title.Height = Scaled(46);
        var row = new Panel { Dock = DockStyle.Bottom, Height = Scaled(40) };
        next = Press("Next", () => Turn(1), 110);
        back = Press("Back", () => Turn(-1), 90);
        var skip = Press("Skip", Close, 90);
        next.Dock = back.Dock = DockStyle.Right;
        skip.Dock = DockStyle.Left;
        row.Controls.AddRange([skip, back, next]);
        Controls.AddRange([words, title, row]);
        Turn(0);
    }

    void Turn(int by)
    {
        if (page + by >= Pages.Length)
        {
            Close();
            return;
        }
        page = Math.Max(0, page + by);
        title.Text = Pages[page].title;
        words.Text = Pages[page].words;
        back.Visible = page > 0;
        next.Text = page == Pages.Length - 1 ? "Done" : "Next";
        Text = $"Welcome to SWARM ({page + 1} of {Pages.Length})";
    }
}
