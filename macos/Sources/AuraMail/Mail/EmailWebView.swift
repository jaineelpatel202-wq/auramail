import SwiftUI
import WebKit

/// Serves `auramail-att://<messageId>/<attachmentId>` from the server with the session — no WebKit disk cache involved.
final class AttachmentSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "auramail-att"
    let api: APIClient
    private var active = Set<ObjectIdentifier>()

    init(api: APIClient) { self.api = api }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let messageId = url.host, url.pathComponents.count >= 2 else {
            task.didFailWithError(URLError(.badURL)); return
        }
        let attachmentId = url.pathComponents[1].removingPercentEncoding ?? url.pathComponents[1]
        let key = ObjectIdentifier(task)
        active.insert(key)
        Task { @MainActor in
            do {
                let (data, type) = try await api.bytes(api.attachmentURL(messageId, attachmentId))
                guard active.contains(key) else { return }
                task.didReceive(URLResponse(url: url, mimeType: type?.components(separatedBy: ";").first, expectedContentLength: data.count, textEncodingName: nil))
                task.didReceive(data)
                task.didFinish()
            } catch {
                if active.contains(key) { task.didFailWithError(error) }
            }
            active.remove(key)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { active.remove(ObjectIdentifier(task)) }
}

enum EmailHTML {
    /// Returns the body HTML with inline cid: images pointed at the attachment scheme, and whether it references remote content.
    /*
     * Everything the reading pane needs to know about a message body, worked out in one pass.
     *
     * This used to hand back the html and whether it had remote images, and the caller then asked `hasQuote`
     * twice more — three whole-document regex scans of the same string, inside the view builder, so they ran
     * again every time the view was rebuilt. Measured on this Mac against a 200KB newsletter with no quote in
     * it, which is the case that cannot stop early: 72ms for the remote scan and 52ms for each quote scan.
     * Around 176ms of main thread, per render, and the view rebuilds when the window is resized.
     */
    static func prepare(_ m: MessageDetail) -> (html: String, hasRemote: Bool, hasQuote: Bool) {
        var html: String
        if let h = m.html, !h.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            html = h
        } else if let t = m.text {
            html = "<div style=\"white-space:pre-wrap\">\(linkify(escape(t)))</div>"
        } else {
            html = "<p style=\"color:#555;font-style:italic\">This message has no content.</p>"
        }
        for a in m.attachments {
            guard let cid = a.contentId?.trimmingCharacters(in: CharacterSet(charactersIn: "<>")), !cid.isEmpty else { continue }
            let id = a.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? a.id
            html = html.replacingOccurrences(of: "cid:\(cid)", with: "\(AttachmentSchemeHandler.scheme)://\(m.id)/\(id)", options: .caseInsensitive)
        }
        let remote = html.range(of: #"(src|background)\s*=\s*["']?https?://|url\(\s*["']?https?://"#, options: [.regularExpression, .caseInsensitive]) != nil
        return (html, remote, hasQuote(html))
    }

    /// Removes every remote (http/https/protocol-relative) reference — used when the WebKit block list is unavailable,
    /// so remote-image blocking still fails closed.
    static func stripRemote(_ html: String) -> String {
        var h = html
        let patterns = [
            #"(?i)\b(src|background|poster|srcset|href|action|data)\s*=\s*(["'])\s*(https?:)?//[^"']*\2"#,
            #"(?i)\b(src|background|poster|srcset|data)\s*=\s*(https?:)?//[^\s>]+"#,
            #"(?i)url\(\s*(["']?)\s*(https?:)?//[^)]*\)"#,
            #"(?i)@import[^;]+;"#,
            #"(?i)<link\b[^>]*>"#,
        ]
        for p in patterns { h = h.replacingOccurrences(of: p, with: "", options: .regularExpression) }
        return h
    }

    /// True when the body quotes an earlier message (collapsed behind “Show quoted text”).
    static func hasQuote(_ html: String) -> Bool {
        html.range(of: #"<blockquote|class=["'][^"']*(gmail_quote|am-quote|yahoo_quoted)|id=["']divRplyFwdMsg"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    static func linkify(_ s: String) -> String {
        s.replacingOccurrences(of: #"(https?://[^\s<]+)"#, with: "<a href=\"$1\">$1</a>", options: .regularExpression)
    }

    static func wrap(_ body: String, dark: Bool = false, hideQuotes: Bool = false) -> String {
        let quotes = hideQuotes ? "blockquote,.gmail_quote,.am-quote,.yahoo_quoted,#divRplyFwdMsg,#divRplyFwdMsg~*{display:none!important}" : ""
        let adaptive = dark ? "html,body{background:#1b1d25!important;color:#e9ebf0!important;} *{background-color:transparent!important;color:inherit!important;border-color:#3a3f4b!important;} a{color:#7fb5ff!important;} img{opacity:.92}" : ""
        return """
        <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
        <style>
          html,body{margin:0;padding:0;background:#fff;color:#111418;}
          body{padding:18px 22px 22px;font:14px/1.55 -apple-system,"Helvetica Neue",sans-serif;word-wrap:break-word;overflow-wrap:anywhere;}
          img{max-width:100%!important;height:auto!important;}
          table{max-width:100%!important;}
          pre{white-space:pre-wrap;}
          a{color:#1f5ad6;}
          blockquote{margin:8px 0 8px 4px;padding-left:12px;border-left:3px solid #cfd5df;color:#363b47;}
          \(adaptive)
          \(quotes)
        </style></head><body>\(body)</body></html>
        """
    }
}

/// A sandboxed email body: JavaScript off, non-persistent website data, remote loads blocked unless allowed,
/// grows to its content height so the conversation scrolls as one page.
struct EmailWebView: NSViewRepresentable {
    let api: APIClient
    let html: String
    let allowRemote: Bool
    var dark = false
    var hideQuotes = false
    var onMailto: (URL) -> Void = { _ in }
    @Binding var height: CGFloat

    fileprivate static var blockRules: WKContentRuleList?
    fileprivate static let rulesJSON = #"[{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}}]"#

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSView {
        let host = EmailBodyHost()
        context.coordinator.host = host
        context.coordinator.installWebView()
        return host
    }

    func updateNSView(_ host: NSView, context: Context) {
        context.coordinator.parent = self
        let key = "\(html.hashValue)-\(allowRemote)-\(dark)-\(hideQuotes)"
        guard context.coordinator.loadedKey != key else { return }
        context.coordinator.loadedKey = key
        context.coordinator.load()
    }

    #if DEBUG
    static let live = NSHashTable<WKWebView>.weakObjects()
    #endif

    final class Coordinator: NSObject, WKNavigationDelegate {
        var parent: EmailWebView
        var loadedKey: String?
        /// The exact document last loaded, so it can be restored if WebKit's renderer dies.
        var lastDocument: String?
        var startedAt: Date?
        weak var host: EmailBodyHost?
        private(set) var web: NoScrollWebView?
        init(_ p: EmailWebView) { parent = p }

        /// Every body gets its own configuration and non-persistent data store, so a web view whose renderer crashed
        /// shares no broken state with any other; a replacement is built from scratch the same way.
        func installWebView() {
            guard let host else { return }
            if let old = web {
                old.navigationDelegate = nil
                old.stopLoading()
                old.removeFromSuperview()
            }
            let cfg = WKWebViewConfiguration()
            cfg.websiteDataStore = .nonPersistent()
            cfg.defaultWebpagePreferences.allowsContentJavaScript = false
            cfg.setURLSchemeHandler(AttachmentSchemeHandler(api: parent.api), forURLScheme: AttachmentSchemeHandler.scheme)
            let w = NoScrollWebView(frame: host.bounds, configuration: cfg)
            w.autoresizingMask = [.width, .height]
            w.navigationDelegate = self
            w.setValue(false, forKey: "drawsBackground")
            // Line wrapping (and so height) depends on width: re-measure when the pane is resized.
            w.onWidthChange = { [weak self, weak w] in if let w { self?.measure(w) } }
            host.addSubview(w)
            web = w
            #if DEBUG
            EmailWebView.live.add(w)
            #endif
        }

        /// Loads the current document, with remote content blocked (or stripped if the block list is unavailable).
        func load() {
            guard let web else { return }
            let p = parent
            let doc = EmailHTML.wrap(p.html, dark: p.dark, hideQuotes: p.hideQuotes)
            // Only built on the branch that uses it. stripRemote is five whole-document regex replacements, and
            // remote images are allowed by default — so this was built and thrown away on every body load.
            let stripped = { EmailHTML.wrap(EmailHTML.stripRemote(p.html), dark: p.dark, hideQuotes: p.hideQuotes) }
            let rules = web.configuration.userContentController
            rules.removeAllContentRuleLists()
            if p.allowRemote {
                lastDocument = doc
                web.loadHTMLString(doc, baseURL: nil)
            } else if let r = EmailWebView.blockRules {
                lastDocument = doc
                rules.add(r)
                web.loadHTMLString(doc, baseURL: nil)
            } else {
                lastDocument = stripped()
                WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "am-block-remote", encodedContentRuleList: EmailWebView.rulesJSON) { [weak self, weak web] list, _ in
                    guard let self, let web else { return }
                    if let list {
                        EmailWebView.blockRules = list
                        rules.add(list)
                        self.lastDocument = doc
                        web.loadHTMLString(doc, baseURL: nil)
                    } else {
                        // Fail closed: without the block list, show the body with every remote reference removed.
                        web.loadHTMLString(stripped(), baseURL: nil)
                    }
                }
            }
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { startedAt = Date() }

        /// WebKit renders in a separate process that macOS may kill under memory pressure; the view then stays
        /// blank until something reloads it. Reload the same (already sanitized / remote-blocked) document.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            #if DEBUG
            FileHandle.standardError.write(Data("[email-body] renderer terminated — rebuilding the web view\n".utf8))
            if ProcessInfo.processInfo.environment["AURAMAIL_NO_WEB_RECOVERY"] != nil { return }
            #endif
            guard webView === web else { return }
            // Don't trust a view whose renderer died: replace it with a new instance and reload the same document.
            installWebView()
            load()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            #if DEBUG
            let pid = rendererPID(webView)
            if let t = startedAt { FileHandle.standardError.write(Data(String(format: "[email-body] loaded in %.0f ms (renderer pid %d)\n", Date().timeIntervalSince(t) * 1000, pid).utf8)) }
            #endif
            measure(webView)
            // Images may still be arriving; measure again shortly.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.measure(webView) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.measure(webView) }
        }

        func measure(_ web: WKWebView) {
            // evaluateJavaScript runs in the app's world even when page scripts are disabled.
            web.evaluateJavaScript("Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)") { v, _ in
                if let h = v as? CGFloat, h > 0, abs(h - self.parent.height) > 1 { self.parent.height = min(h, 40_000) }
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.cancel) }
            let scheme = url.scheme?.lowercased() ?? ""
            // The body itself is loaded with loadHTMLString (about:blank); inline attachments use our scheme.
            if action.navigationType != .linkActivated {
                let inline = ["about", "data", AttachmentSchemeHandler.scheme].contains(scheme)
                let subframe = action.targetFrame?.isMainFrame == false && ["http", "https"].contains(scheme)
                return decisionHandler(inline || subframe ? .allow : .cancel)
            }
            switch scheme {
            case "mailto": parent.onMailto(url)
            case "http", "https", "tel": NSWorkspace.shared.open(url)
            default: break   // file:, javascript:, custom app schemes… are ignored
            }
            decisionHandler(.cancel)
        }
    }
}

#if DEBUG
/// WebKit's renderer process id for a web view (debug diagnostics only; -1 if unavailable).
func rendererPID(_ w: WKWebView) -> Int32 {
    guard w.responds(to: Selector(("_webProcessIdentifier"))) else { return -1 }
    return (w.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value ?? -1
}
#endif

/// Hosts the current email web view (swapped for a fresh one if its renderer dies).
final class EmailBodyHost: NSView {
    override var isFlipped: Bool { true }
    override func scrollWheel(with event: NSEvent) { nextResponder?.scrollWheel(with: event) }
}

/// Lets the outer SwiftUI ScrollView handle scrolling.
final class NoScrollWebView: WKWebView {
    var onWidthChange: (() -> Void)?
    override func scrollWheel(with event: NSEvent) { nextResponder?.scrollWheel(with: event) }
    override func setFrameSize(_ newSize: NSSize) {
        let changed = abs(newSize.width - frame.width) > 1
        super.setFrameSize(newSize)
        if changed { onWidthChange?() }
    }
}
