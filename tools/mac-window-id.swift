// Prints the window number of zmd's document window (used by CI to take screenshots).
// With --list, prints every on-screen window to stderr (for debugging).
import CoreGraphics
import Foundation

let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
if CommandLine.arguments.contains("--list") {
    for w in windows {
        let owner = w[kCGWindowOwnerName as String] as? String ?? "?"
        let layer = (w[kCGWindowLayer as String] as? NSNumber)?.intValue ?? -1
        let number = (w[kCGWindowNumber as String] as? NSNumber)?.intValue ?? -1
        FileHandle.standardError.write("\(number) layer=\(layer) owner=\(owner) bounds=\(w[kCGWindowBounds as String] ?? "")\n".data(using: .utf8)!)
    }
}
for window in windows where (window[kCGWindowOwnerName as String] as? String)?.lowercased() == "zmd"
    && ((window[kCGWindowLayer as String] as? NSNumber)?.intValue ?? -1) == 0 {
    if let number = (window[kCGWindowNumber as String] as? NSNumber)?.intValue {
        print(number)
        break
    }
}
