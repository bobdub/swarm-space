import CoreGraphics
import Foundation

// For os/mac/test.sh: lists the windows that are on the screen, one a line, as "program|layer|x|y|width|height".
// It asks macOS itself, so it sees what a person would, whatever SwarmOS says about itself.
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
for window in windows {
    let program = window[kCGWindowOwnerName as String] as? String ?? ""
    let layer = window[kCGWindowLayer as String] as? Int ?? 0
    let place = window[kCGWindowBounds as String] as? [String: Any] ?? [:]
    let number: (String) -> Int = { Int((place[$0] as? NSNumber)?.doubleValue ?? 0) }
    print("\(program)|\(layer)|\(number("X"))|\(number("Y"))|\(number("Width"))|\(number("Height"))")
}
