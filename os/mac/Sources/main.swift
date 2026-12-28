import AppKit

// Opens the SwarmOS desktop over macOS: its picture behind everything, its bar where the Dock was, and Swarm Browser.
// macOS goes on underneath. What was open there is put away while SwarmOS is on the screen and comes back with Sleep
// or Close (Shell.swift). Nothing of macOS is changed: no setting, no file outside this app's own preferences.

enum Program {
    static let name = "SwarmOS"
    static let id = "network.swarm-space.swarmos"
    /// Swarm Browser's id, from desktop/electron-builder.yml.
    static let browser = "network.swarm-space.browser"
    /// What `--tell` sends to the SwarmOS that is open.
    static let told = Notification.Name("network.swarm-space.swarmos.tell")
    /// Set by os/mac/test.sh: nobody is there to answer a question, and the file named here is where `--tell state` writes.
    static let stateFile = ProcessInfo.processInfo.environment["SWARMOS_TEST_STATE"]
    static var tried: Bool { stateFile != nil }

    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    }

    static func tell(_ command: String) {
        DistributedNotificationCenter.default().postNotificationName(told, object: command, userInfo: nil, deliverImmediately: true)
    }

    static func note(_ words: String) {
        FileHandle.standardError.write((words + "\n").data(using: .utf8) ?? Data())
    }
}

let arguments = Array(CommandLine.arguments.dropFirst())
if arguments == ["--version"] {
    print("\(Program.name) \(Program.version)")
    exit(0)
}
if arguments.count == 2, arguments[0] == "--tell" {
    Program.tell(arguments[1])
    exit(0)
}

// Open already: wake that one.
let me = ProcessInfo.processInfo.processIdentifier
if NSRunningApplication.runningApplications(withBundleIdentifier: Program.id).contains(where: { $0.processIdentifier != me && !$0.isTerminated }) {
    Program.tell("wake")
    exit(0)
}

let application = NSApplication.shared
let shell = Shell()
application.delegate = shell
application.setActivationPolicy(.regular)
application.run()
