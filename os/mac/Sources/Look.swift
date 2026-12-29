import AppKit

/// The colors of the bar in the image (os/files/etc/xdg/tint2/tint2rc), and the picture behind everything.
enum Look {
    static let dark = color(0x14161c), lit = color(0x2a2f3a), light = color(0xd6dae3)

    /// The same picture as in the image (os/files/usr/share/swarmos/background.jpg), put into the app by build.sh.
    static let picture: NSImage? = Bundle.main.url(forResource: "background", withExtension: "jpg").flatMap { NSImage(contentsOf: $0) }

    static func color(_ rgb: Int) -> NSColor {
        NSColor(srgbRed: CGFloat((rgb >> 16) & 0xff) / 255, green: CGFloat((rgb >> 8) & 0xff) / 255, blue: CGFloat(rgb & 0xff) / 255, alpha: 1)
    }

    /// Just above the icons of the desktop, so under every window.
    static let behind = Int(CGWindowLevelForKey(.desktopIconWindow)) + 1
    /// Just above the Dock, and under the menus.
    static let overDock = Int(CGWindowLevelForKey(.dockWindow)) + 1
}

/// A window of the desktop itself: it has no frame, takes no keys, and using it does not put SwarmOS in front of the open program.
final class Layer: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    init(level: Int, view: NSView) {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 100, height: 100), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        self.level = NSWindow.Level(rawValue: level)
        collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        isReleasedWhenClosed = false
        hidesOnDeactivate = false
        // "Hide Others" in another program must not take the desktop away.
        canHide = false
        hasShadow = false
        isOpaque = true
        backgroundColor = Look.dark
        contentView = view
    }
}

/// Draws the part of the picture that lies under its window. The picture fills `whole`, a screen, and what does not fit is cut off evenly.
final class PictureView: NSView {
    var whole: NSRect

    init(whole: NSRect) {
        self.whole = whole
        super.init(frame: .zero)
    }

    required init?(coder: NSCoder) { fatalError("not from a file") }

    override var isOpaque: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        Look.dark.setFill()
        bounds.fill()
        guard let picture = Look.picture, let window = window else { return }
        let size = picture.size
        guard size.width > 0, size.height > 0, whole.width > 0, whole.height > 0 else { return }
        let place = NSRect(x: whole.minX - window.frame.minX, y: whole.minY - window.frame.minY, width: whole.width, height: whole.height)
        let wider = size.width * place.height > size.height * place.width
        let width = wider ? size.height * place.width / place.height : size.width
        let height = wider ? size.height : size.width * place.height / place.width
        let from = NSRect(x: (size.width - width) / 2, y: (size.height - height) / 2, width: width, height: height)
        picture.draw(in: place, from: from, operation: .copy, fraction: 1)
    }
}
