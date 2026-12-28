import AppKit

/// One button of the bar: a picture, a name, or both.
final class BarItem: NSView {
    static let font = NSFont.systemFont(ofSize: 13)
    static let widest: CGFloat = 200

    let picture: NSImage?
    let words: String
    let does: () -> Void
    var lit = false { didSet { needsDisplay = true } }
    private var pressed = false { didSet { needsDisplay = true } }

    init(picture: NSImage?, words: String, hint: String, does: @escaping () -> Void) {
        self.picture = picture
        self.words = words
        self.does = does
        super.init(frame: .zero)
        toolTip = hint
    }

    required init?(coder: NSCoder) { fatalError("not from a file") }

    private var attributes: [NSAttributedString.Key: Any] {
        let cut = NSMutableParagraphStyle()
        cut.lineBreakMode = .byTruncatingTail
        return [.font: BarItem.font, .foregroundColor: Look.light, .paragraphStyle: cut]
    }

    /// How wide it would like to be.
    var wanted: CGFloat {
        let text = words.isEmpty ? 0 : ceil((words as NSString).size(withAttributes: attributes).width) + 2
        let both: CGFloat = picture != nil && text > 0 ? 6 : 0
        return min(BarItem.widest, 10 + (picture == nil ? 0 : 22) + both + text + 10)
    }

    override func draw(_ dirtyRect: NSRect) {
        if lit || pressed {
            Look.lit.setFill()
            NSBezierPath(roundedRect: bounds.insetBy(dx: 2, dy: 4), xRadius: 5, yRadius: 5).fill()
        }
        var left: CGFloat = 10
        if let picture = picture {
            picture.draw(in: NSRect(x: left, y: (bounds.height - 22) / 2, width: 22, height: 22))
            left += 28
        }
        if !words.isEmpty {
            let high = ceil((words as NSString).size(withAttributes: attributes).height)
            let room = NSRect(x: left, y: (bounds.height - high) / 2, width: max(0, bounds.width - left - 8), height: high)
            (words as NSString).draw(in: room, withAttributes: attributes)
        }
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) { pressed = true }

    override func mouseUp(with event: NSEvent) {
        let inside = bounds.contains(convert(event.locationInWindow, from: nil))
        pressed = false
        if inside { does() }
    }
}

/// The bar along the bottom: the menu, the browser, what is open, and the time. Network, sound and battery are in
/// macOS's own bar at the top, which stays, because the open program has its menus there.
final class Bar: NSView {
    private let start: BarItem
    private let browser: BarItem?
    private var open: [BarItem] = []
    private var shown = ""
    private var time = ""

    init(menu: @escaping () -> Void, browser: (picture: NSImage, does: () -> Void)?) {
        self.start = BarItem(picture: NSApp.applicationIconImage, words: "Menu", hint: "Menu", does: menu)
        self.browser = browser.map { BarItem(picture: $0.picture, words: "", hint: "Swarm Browser", does: $0.does) }
        super.init(frame: .zero)
        addSubview(self.start)
        if let button = self.browser { addSubview(button) }
    }

    required init?(coder: NSCoder) { fatalError("not from a file") }

    override var isOpaque: Bool { true }

    /// The programs that are showing, in the order they were opened. `front` is the one in use.
    func show(_ programs: [NSRunningApplication], front: pid_t?, press: @escaping (NSRunningApplication) -> Void) {
        let now = programs.map { "\($0.processIdentifier)" }.joined(separator: ",") + "|\(front ?? 0)"
        guard now != shown else { return }
        shown = now
        open.forEach { $0.removeFromSuperview() }
        open = programs.map { program in
            let name = program.localizedName ?? "Program"
            let button = BarItem(picture: program.icon, words: name, hint: name) { press(program) }
            button.lit = program.processIdentifier == front
            addSubview(button)
            return button
        }
        arrange()
    }

    func show(time: String) {
        guard time != self.time else { return }
        self.time = time
        needsDisplay = true
    }

    private var timeAttributes: [NSAttributedString.Key: Any] {
        [.font: NSFont.systemFont(ofSize: 14), .foregroundColor: NSColor.white]
    }

    private func arrange() {
        var left: CGFloat = 4
        start.frame = NSRect(x: left, y: 0, width: start.wanted, height: bounds.height)
        left += start.wanted + 2
        if let button = browser {
            button.frame = NSRect(x: left, y: 0, width: button.wanted, height: bounds.height)
            left += button.wanted + 6
        }
        let room = max(0, bounds.width - left - 90)
        let each = open.isEmpty ? 0 : room / CGFloat(open.count)
        for button in open {
            let width = max(0, min(button.wanted, each))
            button.frame = NSRect(x: left, y: 0, width: width, height: bounds.height)
            left += width + 2
        }
        needsDisplay = true
    }

    override func resizeSubviews(withOldSize oldSize: NSSize) {
        super.resizeSubviews(withOldSize: oldSize)
        arrange()
    }

    override func draw(_ dirtyRect: NSRect) {
        Look.dark.setFill()
        bounds.fill()
        let size = (time as NSString).size(withAttributes: timeAttributes)
        (time as NSString).draw(at: NSPoint(x: bounds.width - size.width - 14, y: (bounds.height - size.height) / 2), withAttributes: timeAttributes)
    }

    /// Where the menu opens: with its lower left corner on the bar's upper left.
    func corner(for list: NSMenu) -> NSPoint {
        NSPoint(x: 4, y: bounds.height + list.size.height + 2)
    }
}
