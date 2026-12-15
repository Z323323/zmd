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
let config = WKWebViewConfiguration()
if variant.hasPrefix("E") {
    if config.preferences.responds(to: Selector(("_setAllowFileAccessFromFileURLs:"))) {
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
    }
    if variant == "E2", config.responds(to: Selector(("_setAllowUniversalAccessFromFileURLs:"))) {
        config.setValue(true, forKey: "allowUniversalAccessFromFileURLs")
    }
}
let web = WKWebView(frame: .zero, configuration: config)
switch variant {
case "A": web.loadFileURL(index, allowingReadAccessTo: URL(fileURLWithPath: "/"))
case "B": web.loadFileURL(withHash, allowingReadAccessTo: URL(fileURLWithPath: "/"))
case "C": web.loadFileURL(withHash, allowingReadAccessTo: index.deletingLastPathComponent())
case "E1", "E2": web.loadFileURL(withHash, allowingReadAccessTo: URL(fileURLWithPath: "/"))
default: web.loadFileURL(index, allowingReadAccessTo: FileManager.default.homeDirectoryForCurrentUser)
}
print("variant \(variant): ok")
