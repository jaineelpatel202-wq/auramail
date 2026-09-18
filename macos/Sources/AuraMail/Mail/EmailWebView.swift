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
    static func prepare(_ m: MessageDetail) -> (html: String, hasRemote: Bool) {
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
        return (html, remote)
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

    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    static func linkify(_ s: String) -> String {
        s.replacingOccurrences(of: #"(https?://[^\s<]+)"#, with: "<a href=\"$1\">$1</a>", options: .regularExpression)
    }

    static func wrap(_ body: String, dark: Bool = false) -> String {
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
    var onMailto: (URL) -> Void = { _ in }
    @Binding var height: CGFloat

    private static var blockRules: WKContentRuleList?
    private static let rulesJSON = #"[{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}}]"#

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = false
        cfg.setURLSchemeHandler(AttachmentSchemeHandler(api: api), forURLScheme: AttachmentSchemeHandler.scheme)
        let web = NoScrollWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = context.coordinator
        web.setValue(false, forKey: "drawsBackground")
        return web
    }

    func updateNSView(_ web: WKWebView, context: Context) {
        context.coordinator.parent = self
        let key = "\(html.hashValue)-\(allowRemote)-\(dark)"
        guard context.coordinator.loadedKey != key else { return }
        context.coordinator.loadedKey = key
        let doc = EmailHTML.wrap(html, dark: dark)
        let rules = web.configuration.userContentController
        rules.removeAllContentRuleLists()
        if allowRemote {
            web.loadHTMLString(doc, baseURL: nil)
        } else if let r = Self.blockRules {
            rules.add(r)
            web.loadHTMLString(doc, baseURL: nil)
        } else {
            WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "am-block-remote", encodedContentRuleList: Self.rulesJSON) { list, _ in
                if let list {
                    Self.blockRules = list
                    rules.add(list)
                    web.loadHTMLString(doc, baseURL: nil)
                } else {
                    // Fail closed: without the block list, show the body with every remote reference removed.
                    web.loadHTMLString(EmailHTML.wrap(EmailHTML.stripRemote(html), dark: dark), baseURL: nil)
                }
            }
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var parent: EmailWebView
        var loadedKey: String?
        init(_ p: EmailWebView) { parent = p }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            measure(webView)
            // Images may still be arriving; measure again shortly.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.measure(webView) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.measure(webView) }
        }

        private func measure(_ web: WKWebView) {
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

/// Lets the outer SwiftUI ScrollView handle scrolling.
final class NoScrollWebView: WKWebView {
    override func scrollWheel(with event: NSEvent) { nextResponder?.scrollWheel(with: event) }
}
