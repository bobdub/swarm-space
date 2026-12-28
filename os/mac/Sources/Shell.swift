import AppKit

/// The SwarmOS desktop over macOS, and what its menu does.
///
/// macOS has one desktop, so SwarmOS can't have one of its own as on Windows. It lays its picture over the desktop of
/// macOS and its bar over the Dock, and puts away (hides) the programs that were showing. Those come back with Sleep
/// and Close, and by themselves if SwarmOS ends in any other way they are one click in the Dock away: nothing is
/// closed and nothing of macOS is changed. Restart, Sleep and Close are about the app, never about the Mac.
final class Shell: NSObject, NSApplicationDelegate {
    private let me = ProcessInfo.processInfo.processIdentifier
    private let browser = NSWorkspace.shared.urlForApplication(withBundleIdentifier: Program.browser)
    private let welcome = Welcome()
    private let list = NSMenu(title: Program.name)
    private lazy var programs: Programs = Programs(open: { [weak self] place in self?.open(place) })
    private var bar: Bar!
    private var barLayer: Layer!
    /// The picture, one on every screen.
    private var behind: [Layer] = []
    /// More of the picture over what the Dock shows beside the bar.
    private var covers: [Layer] = []
    private var screens = ""
    private var signals: [DispatchSourceSignal] = []
    private let clock: DateFormatter = {
        let made = DateFormatter()
        made.dateFormat = "EEE d MMM  HH:mm"
        return made
    }()

    /// What was showing in macOS when SwarmOS came on the screen. It is put away until Sleep or Close.
    private var before: [NSRunningApplication] = []
    /// What was showing in SwarmOS when it went to sleep.
    private var resting: [NSRunningApplication] = []
    /// What SwarmOS started itself. Close and Restart close these, and nothing else.
    private var ours: [NSRunningApplication] = []
    private var asleep = false
    private var sleptAt = Date.distantPast
    private var leaving = false
    private var finished = false

    // MARK: The start

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .darkAqua)
        NSApp.mainMenu = ownMenu()
        var button: (picture: NSImage, does: () -> Void)?
        if let place = browser {
            button = (picture: NSWorkspace.shared.icon(forFile: place.path), does: { [weak self] in self?.open(place) })
        }
        bar = Bar(menu: { [weak self] in self?.showMenu() }, browser: button)
        barLayer = Layer(level: Look.overDock, view: bar)
        fill(list)
        layout()

        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification,
                     NSWorkspace.didHideApplicationNotification, NSWorkspace.didUnhideApplicationNotification,
                     NSWorkspace.didActivateApplicationNotification] {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.look() }
        }
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            self?.layout()
        }
        DistributedNotificationCenter.default().addObserver(self, selector: #selector(told(_:)), name: Program.told, object: nil,
                                                            suspensionBehavior: .deliverImmediately)
        let tick = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.look() }
        RunLoop.main.add(tick, forMode: .common)
        // Ended from outside: what was put away comes back first.
        for number in [SIGTERM, SIGINT] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
            source.setEventHandler { [weak self] in
                self?.giveBack()
                exit(0)
            }
            source.resume()
            signals.append(source)
        }

        NSApp.activate(ignoringOtherApps: true)
        takeOver()
        if let place = browser {
            open(place)
        } else if ask("SwarmOS opens the Swarm Browser that is installed on this Mac, and found none.\n\nInstall Swarm Browser, then choose Restart SwarmOS in the menu.",
                      yes: "Get Swarm Browser", no: "Later"),
                  let page = URL(string: "https://github.com/bobdub/swarm-space/releases/tag/swarm-browser") {
            NSWorkspace.shared.open(page)
        }
        if !UserDefaults.standard.bool(forKey: "welcomed") {
            UserDefaults.standard.set(true, forKey: "welcomed")
            welcome.open()
        }
        look()
    }

    /// SwarmOS in the Dock, or opening it once more, wakes it.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        wake()
        return false
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        if asleep, Date().timeIntervalSince(sleptAt) > 1 { wake() }
    }

    /// Quit from the Dock, or the Mac is being switched off: nobody is asked anything, and what was put away comes back.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !finished {
            ours.filter { !$0.isTerminated }.forEach { $0.terminate() }
            giveBack()
        }
        return .terminateNow
    }

    // MARK: The screen

    /// The programs that are on the screen, in the order they were opened.
    private func showing() -> [NSRunningApplication] {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular && !$0.isHidden && !$0.isTerminated && $0.processIdentifier != me }
            // The Finder was started with the Mac and has no time of its own: it comes first.
            .sorted { ($0.launchDate ?? .distantPast, $0.processIdentifier) < ($1.launchDate ?? .distantPast, $1.processIdentifier) }
    }

    /// Lays the picture on every screen and the bar along the bottom of the main one. Where the Dock is showing, the bar
    /// and the picture lie over all of it, so that windows keep off the bar the way they keep off the Dock.
    private func layout() {
        let all = NSScreen.screens
        screens = all.map { "\($0.frame)\($0.visibleFrame)" }.joined()
        while behind.count > all.count { behind.removeLast().orderOut(nil) }
        while behind.count < all.count { behind.append(Layer(level: Look.behind, view: PictureView(whole: .zero))) }
        var edges: [(place: NSRect, whole: NSRect)] = []
        for (index, screen) in all.enumerated() {
            let whole = screen.frame, free = screen.visibleFrame
            put(behind[index], at: whole, whole: whole)
            // The bar of macOS at the top stays, so the sides end under it.
            if free.minX > whole.minX {
                edges.append((NSRect(x: whole.minX, y: whole.minY, width: free.minX - whole.minX, height: free.maxY - whole.minY), whole))
            }
            if free.maxX < whole.maxX {
                edges.append((NSRect(x: free.maxX, y: whole.minY, width: whole.maxX - free.maxX, height: free.maxY - whole.minY), whole))
            }
            let gap = free.minY - whole.minY
            let thick: CGFloat = index == 0 ? min(max(36, gap), 72) : 0
            if index == 0 { put(barLayer, at: NSRect(x: whole.minX, y: whole.minY, width: whole.width, height: thick), whole: whole) }
            if gap > thick {
                edges.append((NSRect(x: whole.minX, y: whole.minY + thick, width: whole.width, height: gap - thick), whole))
            }
        }
        while covers.count > edges.count { covers.removeLast().orderOut(nil) }
        while covers.count < edges.count { covers.append(Layer(level: Look.overDock, view: PictureView(whole: .zero))) }
        for (cover, edge) in zip(covers, edges) { put(cover, at: edge.place, whole: edge.whole) }
        if !asleep { barLayer.orderFrontRegardless() }
    }

    private func put(_ layer: Layer, at place: NSRect, whole: NSRect) {
        if let picture = layer.contentView as? PictureView { picture.whole = whole }
        layer.setFrame(place, display: true)
        layer.contentView?.needsDisplay = true
        if !asleep { layer.orderFrontRegardless() }
    }

    private var layers: [Layer] { behind + covers + [barLayer] }

    /// Every second, and whenever a program comes or goes.
    private func look() {
        if NSScreen.screens.map({ "\($0.frame)\($0.visibleFrame)" }).joined() != screens { layout() }
        bar.show(time: clock.string(from: Date()))
        bar.show(showing(), front: NSWorkspace.shared.frontmostApplication?.processIdentifier) { [weak self] program in self?.press(program) }
    }

    /// A program on the bar: brought forward, or put away if it is in front already.
    private func press(_ program: NSRunningApplication) {
        if program.isActive {
            program.hide()
        } else if let place = program.bundleURL {
            NSWorkspace.shared.openApplication(at: place, configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
        } else {
            program.activate(options: [.activateAllWindows])
        }
    }

    // MARK: Coming and going

    /// Puts away what is showing in macOS. Swarm Browser belongs on both sides and stays.
    private func takeOver() {
        before = showing().filter { $0.bundleIdentifier != Program.browser }
        before.forEach { $0.hide() }
    }

    /// Brings back what was put away.
    private func giveBack() {
        (before + resting).filter { !$0.isTerminated }.forEach { $0.unhide() }
        before = []
        resting = []
    }

    @objc func rest() {
        guard !asleep, !leaving else { return }
        asleep = true
        sleptAt = Date()
        welcome.close()
        resting = showing()
        resting.forEach { $0.hide() }
        layers.forEach { $0.orderOut(nil) }
        let back = before.filter { !$0.isTerminated }
        before = []
        back.forEach { $0.unhide() }
        // Only brought forward, never opened anew: that would give a program without a window a new one.
        back.last?.activate(options: [])
        NSApp.hide(nil)
    }

    func wake() {
        guard asleep, !leaving else { return }
        asleep = false
        NSApp.unhideWithoutActivation()
        takeOver()
        layout()
        layers.forEach { $0.orderFrontRegardless() }
        let back = resting.filter { !$0.isTerminated }
        resting = []
        back.forEach { $0.unhide() }
        look()
    }

    @objc func again() { leave(again: true) }

    @objc func shut() { leave(again: false) }

    /// Closes what SwarmOS opened as the person would, then SwarmOS. If something stays open, it asks first.
    private func leave(again: Bool) {
        guard !leaving else { return }
        leaving = true
        welcome.close()
        let mine = ours.filter { !$0.isTerminated }
        mine.forEach { $0.terminate() }
        let started = Date()
        let wait = Timer(timeInterval: 0.25, repeats: true) { [weak self] timer in
            guard let self = self else { return timer.invalidate() }
            let left = mine.filter { !$0.isTerminated }
            if !left.isEmpty, Date().timeIntervalSince(started) < 8 { return }
            timer.invalidate()
            if !left.isEmpty {
                let names = left.map { $0.localizedName ?? "A program" }.joined(separator: ", ")
                let words = "\(names) is still open, and may be asking about something that is not saved.\n\nLeave it open and \(again ? "restart" : "close") SwarmOS?"
                if !self.ask(words, yes: again ? "Restart SwarmOS" : "Close SwarmOS", no: "Go back") {
                    self.leaving = false
                    return
                }
            }
            self.end(again: again)
        }
        RunLoop.main.add(wait, forMode: .common)
    }

    private func end(again: Bool) {
        giveBack()
        layers.forEach { $0.orderOut(nil) }
        if again, let file = Bundle.main.executablePath {
            // Opened again once this one is gone: only one SwarmOS runs.
            let next = Process()
            next.executableURL = URL(fileURLWithPath: "/bin/sh")
            next.arguments = ["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; exec \"$2\"", "sh", String(me), file]
            do { try next.run() } catch { Program.note("SwarmOS could not be opened again: \(error)") }
        }
        finished = true
        NSApp.terminate(nil)
    }

    // MARK: Opening things

    /// Opens a program in SwarmOS. One that SwarmOS started is closed with it; one that was open already is only shown.
    private func open(_ place: URL) {
        let here = place.standardizedFileURL.path
        let already = NSWorkspace.shared.runningApplications.contains { $0.bundleURL?.standardizedFileURL.path == here && !$0.isTerminated }
        NSWorkspace.shared.openApplication(at: place, configuration: NSWorkspace.OpenConfiguration()) { program, wrong in
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                if let program = program {
                    if !already, !self.ours.contains(program) { self.ours.append(program) }
                    self.look()
                } else {
                    self.tell("\(place.deletingPathExtension().lastPathComponent) did not open: \(wrong?.localizedDescription ?? "no reason given")")
                }
            }
        }
    }

    private func open(id: String) {
        guard let place = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { return tell("That program is not on this Mac.") }
        open(place)
    }

    private static let tools: [(name: String, id: String)] = [
        ("Calculator", "com.apple.calculator"), ("Terminal", "com.apple.Terminal"), ("Text editor", "com.apple.TextEdit"),
    ]

    private func fill(_ list: NSMenu) {
        // The same lines in the same order as the menu of the image (os/files/usr/lib/swarmos/start-menu-list), as bobdub asked.
        if let place = browser {
            list.addItem(Line("Swarm Browser") { [weak self] in self?.open(place) })
            list.addItem(.separator())
        }
        let tools = Line("Tools")
        tools.submenu = NSMenu(title: "Tools")
        tools.submenu?.addItem(Line("Files") { NSWorkspace.shared.open(FileManager.default.homeDirectoryForCurrentUser) })
        for tool in Shell.tools {
            tools.submenu?.addItem(Line(tool.name) { [weak self] in self?.open(id: tool.id) })
        }
        list.addItem(tools)
        let installed = Line("Applications")
        installed.submenu = NSMenu(title: "Applications")
        installed.submenu?.addItem(Line("Looking…"))
        installed.submenu?.delegate = programs
        list.addItem(installed)
        list.addItem(.separator())
        // The settings are those of the Mac: SwarmOS has none of its own here.
        list.addItem(Line("Settings") { [weak self] in self?.open(id: "com.apple.systempreferences") })
        list.addItem(Line("Welcome to SWARM") { [weak self] in self?.welcome.open() })
        list.addItem(.separator())
        // As bobdub asked: these are about the app, never about the computer.
        list.addItem(Line("Restart SwarmOS") { [weak self] in self?.again() })
        list.addItem(Line("Sleep") { [weak self] in self?.rest() })
        list.addItem(Line("Close SwarmOS") { [weak self] in self?.shut() })
    }

    /// What macOS's bar at the top shows while SwarmOS itself is in front.
    private func ownMenu() -> NSMenu {
        let top = NSMenu()
        let first = NSMenuItem()
        let lines = NSMenu()
        lines.addItem(withTitle: "About SwarmOS", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        lines.addItem(.separator())
        for (words, action, key) in [("Sleep", #selector(rest), ""), ("Restart SwarmOS", #selector(again), ""), ("Close SwarmOS", #selector(shut), "q")] {
            let line = NSMenuItem(title: words, action: action, keyEquivalent: key)
            line.target = self
            lines.addItem(line)
        }
        first.submenu = lines
        top.addItem(first)
        return top
    }

    private func showMenu() {
        let front = NSWorkspace.shared.frontmostApplication
        NSApp.activate(ignoringOtherApps: true)
        if Program.tried {
            // Nobody is there to choose or to click elsewhere.
            let shut = Timer(timeInterval: 4, repeats: false) { [weak self] _ in self?.list.cancelTracking() }
            RunLoop.main.add(shut, forMode: .common)
        }
        let chose = list.popUp(positioning: nil, at: bar.corner(for: list), in: bar)
        // Nothing chosen: the program that was in use is in use again.
        if !chose, !asleep, let front = front, front.processIdentifier != me, !front.isTerminated, !front.isHidden {
            front.activate(options: [])
        }
    }

    // MARK: Words

    private func tell(_ words: String) {
        if Program.tried { return Program.note(words) }
        let box = NSAlert()
        box.messageText = Program.name
        box.informativeText = words
        NSApp.activate(ignoringOtherApps: true)
        box.runModal()
    }

    private func ask(_ words: String, yes: String, no: String) -> Bool {
        if Program.tried {
            Program.note(words)
            return false
        }
        let box = NSAlert()
        box.messageText = Program.name
        box.informativeText = words
        box.addButton(withTitle: yes)
        box.addButton(withTitle: no)
        NSApp.activate(ignoringOtherApps: true)
        return box.runModal() == .alertFirstButtonReturn
    }

    // MARK: Told from outside

    /// `SwarmOS --tell wake|sleep|restart|close`. The rest is for os/mac/test.sh only.
    @objc private func told(_ note: Notification) {
        guard let what = note.object as? String else { return }
        switch what {
        case "wake": wake()
        case "sleep": rest()
        case "restart": again()
        case "close": shut()
        default:
            guard Program.tried else { return }
            if what == "state" { writeState() }
            if what == "menu" { showMenu() }
            if what == "welcome-done" { welcome.close() }
            if what == "calculator" { open(id: "com.apple.calculator") }
            if what == "editor" { open(id: "com.apple.TextEdit") }
        }
    }

    private func writeState() {
        guard let file = Program.stateFile else { return }
        let names: ([NSRunningApplication]) -> [String] = { $0.filter { !$0.isTerminated }.map { $0.localizedName ?? "" } }
        let place = barLayer.frame
        let state: [String: Any] = [
            "pid": Int(me), "asleep": asleep, "welcome": welcome.isOpen, "browser": browser != nil,
            "bar": [Int(place.minX), Int(place.minY), Int(place.width), Int(place.height)],
            "open": names(showing()), "ours": names(ours), "before": names(before), "resting": names(resting),
        ]
        guard let text = try? JSONSerialization.data(withJSONObject: state, options: [.sortedKeys]) else { return }
        try? text.write(to: URL(fileURLWithPath: file), options: .atomic)
    }
}
