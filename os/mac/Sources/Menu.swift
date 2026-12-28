import AppKit

/// A line of the menu that does something when chosen.
final class Line: NSMenuItem {
    private var does: (() -> Void)?

    convenience init(_ words: String, picture: NSImage? = nil, _ does: (() -> Void)? = nil) {
        self.init(title: words, action: does == nil ? nil : #selector(Line.chosen), keyEquivalent: "")
        self.does = does
        if does != nil { target = self }
        image = picture
    }

    @objc private func chosen() { does?() }
}

/// The programs installed on this Mac: what lies in the Applications folders, with Utilities as a folder of its own.
final class Programs: NSObject, NSMenuDelegate {
    struct Entry {
        let name: String
        let place: URL
        let group: String
    }

    private let open: (URL) -> Void
    private var listed = false

    init(open: @escaping (URL) -> Void) {
        self.open = open
    }

    static func find() -> [Entry] {
        let files = FileManager.default
        let folders = ["/Applications", "/System/Applications", files.homeDirectoryForCurrentUser.appendingPathComponent("Applications").path]
        var found: [Entry] = []
        var seen = Set<String>()
        func look(_ folder: String, group: String, deeper: Bool) {
            guard let names = try? files.contentsOfDirectory(atPath: folder) else { return }
            for name in names where !name.hasPrefix(".") {
                let path = (folder as NSString).appendingPathComponent(name)
                if name.hasSuffix(".app") {
                    let place = URL(fileURLWithPath: path)
                    // SwarmOS itself is open already.
                    if Bundle(url: place)?.bundleIdentifier == Program.id { continue }
                    let shown = (files.displayName(atPath: path) as NSString).deletingPathExtension
                    if seen.insert(group + "/" + shown).inserted { found.append(Entry(name: shown, place: place, group: group)) }
                } else if deeper {
                    var folderThere: ObjCBool = false
                    if files.fileExists(atPath: path, isDirectory: &folderThere), folderThere.boolValue {
                        look(path, group: files.displayName(atPath: path), deeper: false)
                    }
                }
            }
        }
        folders.forEach { look($0, group: "", deeper: true) }
        return found.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// The list is made when it is first looked at: the pictures of a hundred programs take a moment.
    func menuNeedsUpdate(_ menu: NSMenu) {
        guard !listed else { return }
        listed = true
        menu.removeAllItems()
        let found = Programs.find()
        var groups: [String: NSMenu] = [:]
        for entry in found where !entry.group.isEmpty && groups[entry.group] == nil {
            groups[entry.group] = NSMenu(title: entry.group)
        }
        for entry in found {
            let picture = NSWorkspace.shared.icon(forFile: entry.place.path)
            picture.size = NSSize(width: 16, height: 16)
            let open = self.open
            let line = Line(entry.name, picture: picture) { open(entry.place) }
            (groups[entry.group] ?? menu).addItem(line)
        }
        for name in groups.keys.sorted() {
            let folder = Line(name)
            folder.submenu = groups[name]
            menu.addItem(folder)
        }
        if found.isEmpty {
            let none = Line("None found")
            none.isEnabled = false
            menu.addItem(none)
        }
    }
}
