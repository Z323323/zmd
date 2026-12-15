// CI probe: which loadFileURL variant does WebKit accept? Run one variant per process.
import AppKit
import WebKit

let variant = CommandLine.arguments.dropFirst().first ?? "A"
let index = URL(fileURLWithPath: CommandLine.arguments[2])
var parts = URLComponents(url: index, resolvingAgainstBaseURL: false)!
parts.fragment = "theme=dark&font=sans"
let withHash = parts.url!
print("variant \(variant): url=\(withHash.absoluteString) isFile=\(withHash.isFileURL)")
let app = NSApplication.shared
let web = WKWebView(frame: .zero)
switch variant {
case "A": web.loadFileURL(index, allowingReadAccessTo: URL(fileURLWithPath: "/"))
case "B": web.loadFileURL(withHash, allowingReadAccessTo: URL(fileURLWithPath: "/"))
case "C": web.loadFileURL(withHash, allowingReadAccessTo: index.deletingLastPathComponent())
default: web.loadFileURL(index, allowingReadAccessTo: FileManager.default.homeDirectoryForCurrentUser)
}
print("variant \(variant): ok")
