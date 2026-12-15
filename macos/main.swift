// zmd per macOS: finestre native (AppKit, architettura NSDocument) e lo stesso
// editor web della versione Linux (web/, in una WKWebView).
//
// Ponte JS identico a Linux: il JS scrive su window.webkit.messageHandlers.zmd
// (ready, dirty, open-link); qui si chiamano window.zmd.setMarkdown /
// getMarkdown / markSaved / setTheme / setFont / setSource / focus / undo / redo.

import AppKit
import WebKit

let appVersion = "1.2.5"
let background: [String: NSColor] = [
    "light": NSColor(srgbRed: 0xfa / 255.0, green: 0xf9 / 255.0, blue: 0xf5 / 255.0, alpha: 1),
    "dark": NSColor(srgbRed: 0x26 / 255.0, green: 0x26 / 255.0, blue: 0x24 / 255.0, alpha: 1),
]

func isMarkdown(_ url: URL) -> Bool {
    ["md", "markdown"].contains(url.pathExtension.lowercased())
}

/// Stringa JS sicura (JSON) per evaluateJavaScript.
func jsString(_ s: String) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: [s]),
          let arr = String(data: data, encoding: .utf8) else { return "\"\"" }
    return String(arr.dropFirst().dropLast())
}

/// UTF-8 senza BOM e con soli \n, ricordando se il file usava \r\n.
func decodeText(_ data: Data) -> (text: String, crlf: Bool) {
    var s = String(decoding: data, as: UTF8.self)
    if s.unicodeScalars.first == "\u{FEFF}" { s.unicodeScalars.removeFirst() }
    let crlf = s.range(of: "\r\n") != nil
    return (crlf ? s.replacingOccurrences(of: "\r\n", with: "\n") : s, crlf)
}

// MARK: - Impostazioni

enum Settings {
    static let defaults = UserDefaults.standard
    static var theme: String {
        get { defaults.string(forKey: "theme") ?? "system" }
        set { defaults.set(newValue, forKey: "theme") }
    }
    static var font: String {
        get { defaults.string(forKey: "font") ?? "sans" }
        set { defaults.set(newValue, forKey: "font") }
    }
    static var zoom: Double {
        get { let z = defaults.double(forKey: "zoom"); return z > 0 ? z : 1 }
        set { defaults.set(newValue, forKey: "zoom") }
    }
    static var size: NSSize {
        get {
            let w = defaults.double(forKey: "width"), h = defaults.double(forKey: "height")
            return NSSize(width: w > 0 ? w : 960, height: h > 0 ? h : 820)
        }
        set {
            defaults.set(Double(newValue.width), forKey: "width")
            defaults.set(Double(newValue.height), forKey: "height")
        }
    }
}

// MARK: - Documento

@objc(MarkdownDocument)
final class MarkdownDocument: NSDocument {
    var text = ""
    var crlf = false
    var lastSavedText: String?

    var editor: EditorWindowController? { windowControllers.first as? EditorWindowController }

    // Salvataggio classico (Salva / Non salvare), come su Linux: il file su
    // disco cambia solo quando lo chiedi.
    override class var autosavesInPlace: Bool { false }

    override func makeWindowControllers() {
        let controller = EditorWindowController()
        addWindowController(controller)
        controller.load(text)
    }

    override func read(from data: Data, ofType typeName: String) throws {
        let decoded = decodeText(data)
        text = decoded.text
        crlf = decoded.crlf
        lastSavedText = decoded.text
        editor?.load(text) // "Ripristina"
    }

    override func data(ofType typeName: String) throws -> Data {
        Data((crlf ? text.replacingOccurrences(of: "\n", with: "\r\n") : text).utf8)
    }

    // Il testo sta nell'editor web: lo si legge (in modo asincrono) prima di
    // lasciare che NSDocument scriva il file.
    override func save(to url: URL, ofType typeName: String, for saveOperation: NSDocument.SaveOperationType,
                       completionHandler: @escaping (Error?) -> Void) {
        guard let editor = editor else {
            super.save(to: url, ofType: typeName, for: saveOperation, completionHandler: completionHandler)
            return
        }
        editor.fetchMarkdown { markdown in
            guard let markdown = markdown else {
                completionHandler(NSError(domain: NSCocoaErrorDomain, code: NSFileWriteUnknownError, userInfo: [
                    NSLocalizedDescriptionKey: "Could not read the editor content.",
                ]))
                return
            }
            self.text = markdown
            super.save(to: url, ofType: typeName, for: saveOperation) { error in
                if error == nil && saveOperation != .saveToOperation {
                    self.lastSavedText = markdown
                    editor.didSave()
                }
                completionHandler(error)
            }
        }
    }

    // Formule e diagrammi fuori dallo schermo si disegnano solo quando servono:
    // prima di stampare si disegna tutto.
    override func printDocument(_ sender: Any?) {
        guard let web = editor?.web else { super.printDocument(sender); return }
        web.callAsyncJavaScript("await zmd.renderAll()", arguments: [:], in: nil, in: .page) { _ in
            super.printDocument(sender)
        }
    }

    override func printOperation(withSettings printSettings: [NSPrintInfo.AttributeKey: Any]) throws -> NSPrintOperation {
        guard let web = editor?.web else {
            throw NSError(domain: NSCocoaErrorDomain, code: NSFeatureUnsupportedError, userInfo: nil)
        }
        let operation = web.printOperation(with: printInfo)
        operation.view?.frame = web.bounds
        return operation
    }

    // File modificato da un altro programma
    override func presentedItemDidChange() {
        super.presentedItemDidChange()
        DispatchQueue.main.async { [weak self] in self?.checkDisk() }
    }

    private func checkDisk() {
        guard let url = fileURL, let data = try? Data(contentsOf: url) else { return }
        if decodeText(data).text == lastSavedText { return }
        if isDocumentEdited {
            editor?.showExternalChange()
        } else {
            reloadFromDisk()
            editor?.showToast("Reloaded: the file changed on disk")
        }
    }

    func reloadFromDisk() {
        guard let url = fileURL, let data = try? Data(contentsOf: url) else { return }
        let decoded = decodeText(data)
        text = decoded.text
        crlf = decoded.crlf
        lastSavedText = decoded.text
        fileModificationDate = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date
        updateChangeCount(.changeCleared)
        editor?.load(text)
    }
}

// MARK: - Finestra dell'editor

/// Evita il ciclo di riferimenti WKUserContentController → finestra.
final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}

final class EditorWindowController: NSWindowController, NSWindowDelegate, NSMenuItemValidation,
    WKNavigationDelegate, WKScriptMessageHandler, NSSearchFieldDelegate {
    let web: WKWebView
    private let indexURL: URL
    private var ready = false
    private var pending: String?
    private var source = false
    private var externalAlertShown = false
    private let findBar = NSStackView()
    private let searchField = NSSearchField()
    private let findLabel = NSTextField(labelWithString: "")
    private let toast = NSTextField(labelWithString: "")
    private var toastTimer: Timer?

    init() {
        indexURL = Bundle.main.resourceURL!.appendingPathComponent("web/index.html").absoluteURL
        let config = WKWebViewConfiguration()
        // l'editor carica KaTeX, Mermaid e le immagini del documento da file://
        if config.preferences.responds(to: Selector(("_setAllowFileAccessFromFileURLs:"))) {
            config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
        }
        if config.responds(to: Selector(("_setAllowUniversalAccessFromFileURLs:"))) {
            config.setValue(true, forKey: "allowUniversalAccessFromFileURLs")
        }
        web = WKWebView(frame: .zero, configuration: config)

        let window = NSWindow(contentRect: NSRect(origin: .zero, size: Settings.size),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.titlebarAppearsTransparent = true
        window.minSize = NSSize(width: 420, height: 300)
        super.init(window: window)
        window.delegate = self
        shouldCascadeWindows = true

        web.configuration.userContentController.add(WeakScriptHandler(self), name: "zmd")
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.setValue(false, forKey: "drawsBackground")
        web.pageZoom = CGFloat(Settings.zoom)
        if #available(macOS 13.3, *) {
            web.isInspectable = ProcessInfo.processInfo.environment["ZMD_DEBUG"] != nil
        }
        buildLayout(window)
        window.center()
        applyTheme()
        loadPage()
    }

    required init?(coder: NSCoder) { fatalError("non usato") }

    private var markdownDocument: MarkdownDocument? { document as? MarkdownDocument }

    private func buildLayout(_ window: NSWindow) {
        searchField.placeholderString = "Find in document"
        searchField.delegate = self
        searchField.target = self
        searchField.action = #selector(searchChanged(_:))
        searchField.sendsSearchStringImmediately = true
        searchField.widthAnchor.constraint(equalToConstant: 280).isActive = true
        let previous = NSButton(image: NSImage(systemSymbolName: "chevron.up", accessibilityDescription: "Previous")!,
                                target: self, action: #selector(zmdFindPrevious(_:)))
        let next = NSButton(image: NSImage(systemSymbolName: "chevron.down", accessibilityDescription: "Next")!,
                            target: self, action: #selector(zmdFindNext(_:)))
        let done = NSButton(title: "Done", target: self, action: #selector(closeFind(_:)))
        for b in [previous, next, done] { b.bezelStyle = .rounded }
        findLabel.textColor = .secondaryLabelColor
        findBar.orientation = .horizontal
        findBar.spacing = 6
        findBar.edgeInsets = NSEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        findBar.setViews([searchField, previous, next, findLabel], in: .leading)
        findBar.setViews([done], in: .trailing)
        findBar.isHidden = true

        let stack = NSStackView(views: [findBar, web])
        stack.orientation = .vertical
        stack.spacing = 0
        stack.translatesAutoresizingMaskIntoConstraints = false

        toast.isHidden = true
        toast.wantsLayer = true
        toast.drawsBackground = true
        toast.isBezeled = false
        toast.backgroundColor = NSColor.black.withAlphaComponent(0.78)
        toast.textColor = .white
        toast.alignment = .center
        toast.layer?.cornerRadius = 8
        toast.layer?.masksToBounds = true
        toast.translatesAutoresizingMaskIntoConstraints = false

        let container = NSView()
        container.addSubview(stack)
        container.addSubview(toast)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            stack.topAnchor.constraint(equalTo: container.topAnchor),
            stack.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            findBar.leadingAnchor.constraint(equalTo: stack.leadingAnchor),
            findBar.trailingAnchor.constraint(equalTo: stack.trailingAnchor),
            web.leadingAnchor.constraint(equalTo: stack.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: stack.trailingAnchor),
            toast.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            toast.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -24),
            toast.heightAnchor.constraint(greaterThanOrEqualToConstant: 30),
        ])
        window.contentView = container
    }

    // MARK: JS

    func js(_ code: String, _ done: ((Any?) -> Void)? = nil) {
        web.evaluateJavaScript(code) { result, error in
            if let error = error { NSLog("zmd: errore JS: %@", error.localizedDescription) }
            done?(result)
        }
    }

    func load(_ text: String) {
        guard ready else { pending = text; return }
        let base = markdownDocument?.fileURL.map { jsString($0.deletingLastPathComponent().path) } ?? "null"
        js("zmd.setMarkdown(\(jsString(text)), \(base))")
    }

    func fetchMarkdown(_ done: @escaping (String?) -> Void) {
        guard ready else { done(markdownDocument?.text); return }
        js("zmd.getMarkdown()") { done($0 as? String) }
    }

    func didSave() {
        if let dir = markdownDocument?.fileURL?.deletingLastPathComponent() {
            js("document.getElementById('base').href = \(jsString(dir.absoluteString))")
        }
        js("zmd.markSaved()")
    }

    func applyTheme() {
        guard let window = window else { return }
        let dark = window.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let name = dark ? "dark" : "light"
        window.backgroundColor = background[name]
        if ready { js("zmd.setTheme(\(jsString(name))); zmd.setFont(\(jsString(Settings.font)))") }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? String, let data = body.data(using: .utf8),
              let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
        switch msg["type"] as? String {
        case "ready":
            ready = true
            applyTheme()
            if let text = pending { pending = nil; load(text) }
            window?.makeFirstResponder(web)
        case "dirty":
            let dirty = (msg["value"] as? Bool) ?? false
            markdownDocument?.updateChangeCount(dirty ? .changeDone : .changeCleared)
        case "open-link":
            openLink(msg["href"] as? String ?? "")
        default:
            break
        }
    }

    // MARK: link e navigazione

    private func openLink(_ href: String) {
        if href.isEmpty { return }
        if href.contains("://") || href.hasPrefix("mailto:") {
            if let url = URL(string: href) { NSWorkspace.shared.open(url) }
            return
        }
        let raw = String(href.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
        if raw.isEmpty { return }
        let base = markdownDocument?.fileURL?.deletingLastPathComponent()
            ?? FileManager.default.homeDirectoryForCurrentUser
        let target = URL(fileURLWithPath: raw.removingPercentEncoding ?? raw, relativeTo: base).standardizedFileURL
        if isMarkdown(target) && FileManager.default.fileExists(atPath: target.path) {
            AppDelegate.open(target)
        } else {
            NSWorkspace.shared.open(target)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "about" || (url.isFileURL && url.standardizedFileURL.path == indexURL.standardizedFileURL.path) {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        if url.isFileURL {
            // file trascinato nella finestra
            if isMarkdown(url) { AppDelegate.open(url) } else { showToast("zmd opens only Markdown files (.md)") }
        } else if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // il motore web si è chiuso: si ricarica l'ultima versione nota
        ready = false
        pending = markdownDocument?.text ?? ""
        loadPage()
    }

    /// Tema e carattere vanno nell'indirizzo: la pagina nasce con i colori giusti, senza lampi.
    private func loadPage() {
        let dark = window?.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        var parts = URLComponents(url: indexURL, resolvingAgainstBaseURL: true)!
        parts.fragment = "theme=\(dark ? "dark" : "light")&font=\(Settings.font)"
        web.loadFileURL(parts.url ?? indexURL, allowingReadAccessTo: URL(fileURLWithPath: "/"))
    }

    // MARK: avvisi

    func showToast(_ text: String) {
        toast.stringValue = "   \(text)   "
        toast.isHidden = false
        toastTimer?.invalidate()
        toastTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: false) { [weak self] _ in
            self?.toast.isHidden = true
        }
    }

    func showExternalChange() {
        guard let window = window, !externalAlertShown else { return }
        externalAlertShown = true
        let alert = NSAlert()
        alert.messageText = "The file was changed by another program."
        alert.informativeText = "This window has unsaved changes."
        alert.addButton(withTitle: "Reload")
        alert.addButton(withTitle: "Keep My Changes")
        alert.beginSheetModal(for: window) { [weak self] response in
            self?.externalAlertShown = false
            if response == .alertFirstButtonReturn { self?.markdownDocument?.reloadFromDisk() }
        }
    }

    // MARK: azioni dei menu

    @objc func zmdUndo(_ sender: Any?) { js("zmd.undo()") }
    @objc func zmdRedo(_ sender: Any?) { js("zmd.redo()") }

    @objc func zmdToggleSource(_ sender: Any?) {
        source.toggle()
        js("zmd.setSource(\(source))")
    }

    @objc func zmdZoomIn(_ sender: Any?) { setZoom(web.pageZoom + 0.1) }
    @objc func zmdZoomOut(_ sender: Any?) { setZoom(web.pageZoom - 0.1) }
    @objc func zmdZoomReset(_ sender: Any?) { setZoom(1) }

    private func setZoom(_ value: CGFloat) {
        let z = min(3, max(0.5, value))
        web.pageZoom = z
        Settings.zoom = Double(z)
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(zmdToggleSource(_:)) { item.state = source ? .on : .off }
        return true
    }

    // MARK: ricerca

    @objc func zmdFind(_ sender: Any?) {
        findBar.isHidden = false
        window?.makeFirstResponder(searchField)
        searchField.currentEditor()?.selectAll(nil)
    }

    @objc func zmdFindNext(_ sender: Any?) {
        if findBar.isHidden { zmdFind(sender) } else { find(backwards: false) }
    }

    @objc func zmdFindPrevious(_ sender: Any?) {
        if findBar.isHidden { zmdFind(sender) } else { find(backwards: true) }
    }

    @objc func closeFind(_ sender: Any?) {
        findBar.isHidden = true
        findLabel.stringValue = ""
        window?.makeFirstResponder(web)
        js("zmd.focus()")
    }

    @objc func searchChanged(_ sender: Any?) {
        // testo cambiato: si cerca di nuovo dall'inizio
        js("getSelection().removeAllRanges()") { [weak self] _ in self?.find(backwards: false) }
    }

    private func find(backwards: Bool) {
        let text = searchField.stringValue
        if text.isEmpty { findLabel.stringValue = ""; return }
        let config = WKFindConfiguration()
        config.backwards = backwards
        config.caseSensitive = false
        config.wraps = true
        web.find(text, configuration: config) { [weak self] _ in self?.countMatches(text) }
    }

    /// Numero di risultati, come nella versione Linux.
    private func countMatches(_ text: String) {
        let code = """
        (() => {
          const q = \(jsString(text)).toLowerCase()
          const src = document.body.classList.contains('source')
          const t = (src ? document.getElementById('source').value : document.querySelector('.tiptap').innerText).toLowerCase()
          let n = 0, i = 0
          while ((i = t.indexOf(q, i)) !== -1) { n++; i += q.length }
          return n
        })()
        """
        js(code) { [weak self] value in
            guard let self = self, self.searchField.stringValue == text else { return }
            let n = (value as? NSNumber)?.intValue ?? 0
            self.findLabel.stringValue = n == 0 ? "No results" : (n == 1 ? "1 result" : "\(n) results")
        }
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if selector == #selector(NSResponder.cancelOperation(_:)) {
            closeFind(nil)
            return true
        }
        if selector == #selector(NSResponder.insertNewline(_:)) || selector == #selector(NSResponder.insertLineBreak(_:)) {
            find(backwards: NSApp.currentEvent?.modifierFlags.contains(.shift) ?? false)
            return true
        }
        return false
    }

    // MARK: chiusura

    func windowWillClose(_ notification: Notification) {
        if let window = window, let view = window.contentView,
           !window.styleMask.contains(.fullScreen), !window.isZoomed {
            Settings.size = view.frame.size
        }
        toastTimer?.invalidate()
        web.configuration.userContentController.removeScriptMessageHandler(forName: "zmd")
    }
}

// MARK: - Applicazione

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var appearanceObservation: NSKeyValueObservation?
    private var commandLineFiles: [URL] = []
    private var themeItems: [NSMenuItem] = []
    private var fontItems: [NSMenuItem] = []

    static func editors() -> [EditorWindowController] {
        NSDocumentController.shared.documents.flatMap { $0.windowControllers.compactMap { $0 as? EditorWindowController } }
    }

    /// Apre un file Markdown; se non esiste ancora, una finestra che lo creerà al primo salvataggio.
    static func open(_ url: URL) {
        let controller = NSDocumentController.shared
        if FileManager.default.fileExists(atPath: url.path) {
            controller.openDocument(withContentsOf: url, display: true) { _, _, error in
                if let error = error { NSApp.presentError(error) }
            }
        } else if let document = try? controller.openUntitledDocumentAndDisplay(true) {
            document.fileURL = url
        }
    }

    func applicationWillFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = buildMenu()
        applyAppearance()
        // `zmd file.md` dal Terminale (eseguibile lanciato direttamente)
        commandLineFiles = CommandLine.arguments.dropFirst()
            .filter { !$0.hasPrefix("-") }
            .map { URL(fileURLWithPath: $0).standardizedFileURL }
            .filter { isMarkdown($0) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        for url in commandLineFiles { AppDelegate.open(url) }
        appearanceObservation = NSApp.observe(\.effectiveAppearance) { _, _ in
            DispatchQueue.main.async { AppDelegate.editors().forEach { $0.applyTheme() } }
        }
    }

    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool { commandLineFiles.isEmpty }

    // MARK: tema e carattere

    private func applyAppearance() {
        switch Settings.theme {
        case "light": NSApp.appearance = NSAppearance(named: .aqua)
        case "dark": NSApp.appearance = NSAppearance(named: .darkAqua)
        default: NSApp.appearance = nil
        }
        for item in themeItems { item.state = (item.representedObject as? String) == Settings.theme ? .on : .off }
        for item in fontItems { item.state = (item.representedObject as? String) == Settings.font ? .on : .off }
        DispatchQueue.main.async { AppDelegate.editors().forEach { $0.applyTheme() } }
    }

    @objc func chooseTheme(_ sender: NSMenuItem) {
        Settings.theme = sender.representedObject as? String ?? "system"
        applyAppearance()
    }

    @objc func chooseFont(_ sender: NSMenuItem) {
        Settings.font = sender.representedObject as? String ?? "sans"
        applyAppearance()
    }

    // MARK: finestre informative

    @objc func showAbout(_ sender: Any?) {
        let credits = NSAttributedString(
            string: "Minimal Markdown editor that renders while you type.\nBuilt with AppKit, WebKit and TipTap / ProseMirror.\nhttps://github.com/Z323323/zmd",
            attributes: [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.labelColor])
        NSApp.orderFrontStandardAboutPanel(options: [
            .applicationName: "zmd",
            .applicationVersion: appVersion,
            .credits: credits,
            NSApplication.AboutPanelOptionKey(rawValue: "Copyright"): "Z323323",
        ])
    }

    @objc func showShortcuts(_ sender: Any?) {
        let alert = NSAlert()
        alert.messageText = "Keyboard Shortcuts"
        alert.informativeText = """
        ⌘N new · ⌘O open · ⌘S save · ⇧⌘S save as · ⌘P print · ⌘W close
        ⌘F find · ⌘G next · ⌘U Markdown source · ⌘+ / ⌘− zoom
        ⌘B bold · ⌘I italic · ⌘E code · ⌘K link · ⌘⌥1–3 headings
        ⇧⌘8 bulleted list · ⇧⌘7 numbered · ⇧⌘9 tasks · ⇧⌘B quote
        Tab / ⇧Tab indent or outdent a list item · ⌘click opens a link

        While you type: # space → heading, - space → list, [ ] → task,
        ``` → code, $…$ → math, > → quote, --- → rule
        """
        alert.runModal()
    }

    // MARK: menu

    private func item(_ title: String, _ action: String?, _ key: String = "",
                      _ modifiers: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action.map { NSSelectorFromString($0) }, keyEquivalent: key)
        item.keyEquivalentModifierMask = modifiers
        item.target = target
        return item
    }

    private func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
        let menu = NSMenu(title: title)
        items.forEach { menu.addItem($0) }
        let host = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        host.submenu = menu
        return host
    }

    private func choice(_ title: String, _ value: String, _ action: String) -> NSMenuItem {
        let it = item(title, action, target: self)
        it.representedObject = value
        return it
    }

    private func buildMenu() -> NSMenu {
        let main = NSMenu()

        let services = submenu("Services", [])
        NSApp.servicesMenu = services.submenu
        main.addItem(submenu("zmd", [
            item("About zmd", "showAbout:", target: self),
            .separator(),
            services,
            .separator(),
            item("Hide zmd", "hide:", "h"),
            item("Hide Others", "hideOtherApplications:", "h", [.command, .option]),
            item("Show All", "unhideAllApplications:"),
            .separator(),
            item("Quit zmd", "terminate:", "q"),
        ]))

        let recent = submenu("Open Recent", [item("Clear Menu", "clearRecentDocuments:")])
        let setMenuName = NSSelectorFromString("_setMenuName:")
        if let menu = recent.submenu, menu.responds(to: setMenuName) {
            menu.perform(setMenuName, with: "NSRecentDocumentsMenu")
        }
        main.addItem(submenu("File", [
            item("New", "newDocument:", "n"),
            item("Open…", "openDocument:", "o"),
            recent,
            .separator(),
            item("Close", "performClose:", "w"),
            item("Save", "saveDocument:", "s"),
            item("Save As…", "saveDocumentAs:", "s", [.command, .shift]),
            item("Revert to Saved", "revertDocumentToSaved:"),
            .separator(),
            item("Print…", "printDocument:", "p"),
        ]))

        main.addItem(submenu("Edit", [
            item("Undo", "zmdUndo:", "z"),
            item("Redo", "zmdRedo:", "z", [.command, .shift]),
            .separator(),
            item("Cut", "cut:", "x"),
            item("Copy", "copy:", "c"),
            item("Paste", "paste:", "v"),
            item("Select All", "selectAll:", "a"),
            .separator(),
            item("Find…", "zmdFind:", "f"),
            item("Find Next", "zmdFindNext:", "g"),
            item("Find Previous", "zmdFindPrevious:", "g", [.command, .shift]),
        ]))

        themeItems = [choice("Follow System", "system", "chooseTheme:"),
                      choice("Light", "light", "chooseTheme:"),
                      choice("Dark", "dark", "chooseTheme:")]
        fontItems = [choice("Sans Serif", "sans", "chooseFont:"),
                     choice("Serif", "serif", "chooseFont:")]
        let zoomEqual = item("Zoom In", "zmdZoomIn:", "=")
        zoomEqual.isHidden = true // ⌘= come ⌘+ sulle tastiere americane
        main.addItem(submenu("View", [
            item("Show Markdown Source", "zmdToggleSource:", "u"),
            .separator(),
            item("Zoom In", "zmdZoomIn:", "+"),
            zoomEqual,
            item("Zoom Out", "zmdZoomOut:", "-"),
            item("Actual Size", "zmdZoomReset:", "0"),
            .separator(),
            submenu("Theme", themeItems),
            submenu("Font", fontItems),
            .separator(),
            item("Enter Full Screen", "toggleFullScreen:", "f", [.command, .control]),
        ]))

        let window = submenu("Window", [
            item("Minimize", "performMiniaturize:", "m"),
            item("Zoom", "performZoom:"),
            .separator(),
            item("Bring All to Front", "arrangeInFront:"),
        ])
        NSApp.windowsMenu = window.submenu
        main.addItem(window)

        let help = submenu("Help", [item("Keyboard Shortcuts", "showShortcuts:", "?", .command, target: self)])
        NSApp.helpMenu = help.submenu
        main.addItem(help)
        return main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
