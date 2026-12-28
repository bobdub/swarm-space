import AppKit

/// A few pages on what SwarmOS is, shown once over the desktop and found in the menu afterwards.
final class Welcome: NSObject, NSWindowDelegate {
    static let pages: [(title: String, words: String)] = [
        ("Welcome to SwarmOS",
         "SwarmOS is a desktop built around SWARM, the Imagination network.\n\nIt opens Swarm Browser, where your account, your posts, your calls and the 3D world are. On a Mac it runs as an app, over the desktop of macOS, and leaves macOS as it is.\n\nThese few pages say how to find your way. You can skip them, and find them again in the menu."),
        ("How it differs from a regular system",
         "Your account is a key, not a login. You sign in to SWARM in the browser, and your Recovery Link brings the account back on any computer.\n\nIt keeps to itself. What was open in macOS is put away while SwarmOS is on the screen, and is back the moment you leave. No setting of your Mac is changed.\n\nNo company in the middle. SWARM connects you to other people directly."),
        ("Finding your way",
         "The Menu button at the left of the bar opens everything:\n\n  \u{2022}  Swarm Browser\n  \u{2022}  Tools: files, calculator, terminal, text editor\n  \u{2022}  Applications: the programs installed on this Mac\n  \u{2022}  Sleep, Restart and Close\n\nThe bar shows what is open. Click a program there to bring it forward, and once more to put it away. Network, sound and battery stay in the bar of macOS at the top."),
        ("Sleep, Restart and Close",
         "Sleep puts SwarmOS to rest and shows macOS. Everything stays open: SwarmOS in the Dock wakes it.\n\nRestart closes what you opened in SwarmOS and opens it again.\n\nClose closes SwarmOS and what you opened in it. macOS is back as you left it.\n\nThese are about the app. The Mac itself is switched off from the Apple menu, as always."),
    ]

    private let window: NSWindow
    private let title = NSTextField(labelWithString: "")
    private let words = NSTextField(wrappingLabelWithString: "")
    private let back = NSButton(title: "Back", target: nil, action: nil)
    private let next = NSButton(title: "Next", target: nil, action: nil)
    private let skip = NSButton(title: "Skip", target: nil, action: nil)
    private var page = 0

    var isOpen: Bool { window.isVisible }

    override init() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 420), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init()
        window.isReleasedWhenClosed = false
        // Over the browser, which opens at the same moment.
        window.level = .floating
        window.delegate = self
        guard let content = window.contentView else { return }
        title.font = NSFont.systemFont(ofSize: 20, weight: .semibold)
        title.frame = NSRect(x: 28, y: 362, width: 544, height: 30)
        words.font = NSFont.systemFont(ofSize: 14)
        words.frame = NSRect(x: 28, y: 72, width: 544, height: 274)
        skip.frame = NSRect(x: 24, y: 20, width: 90, height: 32)
        back.frame = NSRect(x: 372, y: 20, width: 96, height: 32)
        next.frame = NSRect(x: 476, y: 20, width: 100, height: 32)
        next.keyEquivalent = "\r"
        for (button, action) in [(skip, #selector(done)), (back, #selector(earlier)), (next, #selector(later))] {
            button.target = self
            button.action = action
            button.bezelStyle = .rounded
            content.addSubview(button)
        }
        content.addSubview(title)
        content.addSubview(words)
    }

    func open() {
        page = 0
        turn()
        window.center()
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    func close() { window.orderOut(nil) }

    private func turn() {
        title.stringValue = Welcome.pages[page].title
        words.stringValue = Welcome.pages[page].words
        back.isEnabled = page > 0
        next.title = page == Welcome.pages.count - 1 ? "Done" : "Next"
        window.title = "Welcome to SWARM (\(page + 1) of \(Welcome.pages.count))"
    }

    @objc private func done() { close() }

    @objc private func earlier() {
        page = max(0, page - 1)
        turn()
    }

    @objc private func later() {
        if page == Welcome.pages.count - 1 { return close() }
        page += 1
        turn()
    }
}
