import SwiftUI
import WebKit

/// Drives the composer's rich-text web view. The page is a single contenteditable element; page scripts are disabled,
/// and every command runs in WebKit's isolated client world, so HTML quoted from an email can never execute.
@MainActor
@Observable
final class EditorController {
    /// Formatting state at the caret (for the toolbar)
    var state = FormatState()
    var ready = false
    @ObservationIgnored weak var web: WKWebView?
    @ObservationIgnored var onChange: () -> Void = {}
    @ObservationIgnored var pending: [String] = []

    struct FormatState: Equatable { var bold = false, italic = false, underline = false, ul = false, ol = false, quote = false, link = false }

    func run(_ js: String) {
        guard let web, ready else { pending.append(js); return }
        web.evaluateJavaScript(js, in: nil, in: .defaultClient) { _ in }
    }

    func value(_ js: String) async -> Any? {
        guard let web, ready else { return nil }
        return try? await web.evaluateJavaScript(js, contentWorld: .defaultClient)
    }

    func flushPending() { let p = pending; pending = []; p.forEach(run) }

    static func quote(_ s: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: [s])
        let arr = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        return String(arr.dropFirst().dropLast())
    }

    /* Formatting */
    func exec(_ cmd: String, _ arg: String? = nil) { run("AM.exec(\(Self.quote(cmd)), \(arg.map(Self.quote) ?? "null"))") }
    func link(_ url: String) { run("AM.link(\(Self.quote(url)))") }
    func clearFormatting() { run("AM.clear()") }
    func focus() { run("AM.focus()") }

    /* Content */
    func html() async -> String { await value("AM.html()") as? String ?? "" }
    func text() async -> String { await value("AM.text()") as? String ?? "" }
    func userText() async -> String { await value("AM.userText()") as? String ?? "" }
    func selectedText() async -> String { await value("AM.selectedText()") as? String ?? "" }
    func isEmpty() async -> Bool { await value("AM.isEmpty()") as? Bool ?? true }
    func setUserHTML(_ html: String) { run("AM.setUserHTML(\(Self.quote(html)))") }
    func replaceSelection(_ text: String) { run("AM.replaceSelection(\(Self.quote(text)))") }
    func appendUserText(_ text: String) { run("AM.appendUserText(\(Self.quote(text)))") }
    func setSignature(_ html: String?) { run("AM.setSignature(\(html.map(Self.quote) ?? "null"))") }
    func insertHTML(_ html: String) { run("AM.exec('insertHTML', \(Self.quote(html)))") }
    /// Replaces the first occurrence of `original` in the user's text (writing-check suggestion).
    func applySuggestion(_ original: String, _ replacement: String) async -> Bool {
        await value("AM.replaceText(\(Self.quote(original)), \(Self.quote(replacement)))") as? Bool ?? false
    }
}

struct RichEditor: NSViewRepresentable {
    let controller: EditorController
    let initialHTML: String

    private static let css = """
    html,body{margin:0;padding:0;background:#fff;color:#111318;}
    #am-editor{min-height:100vh;box-sizing:border-box;padding:16px 20px 40px;outline:none;font:14px/1.6 -apple-system,"Helvetica Neue",sans-serif;word-wrap:break-word;overflow-wrap:anywhere;}
    #am-editor:empty:before{content:attr(data-placeholder);color:#6b7280;}
    #am-editor p{margin:0 0 .6em;}
    blockquote{margin:8px 0 8px 4px;padding-left:12px;border-left:3px solid #cfd5df;color:#363b47;}
    a{color:#1f5ad6;} img{max-width:100%;height:auto;}
    .am-signature{margin-top:14px;color:#363b47;}
    .am-quote{margin-top:18px;padding-top:10px;border-top:1px solid #e2e5eb;color:#363b47;}
    """

    /// Helper API in the isolated client world.
    private static let helper = """
    (function(){
      const ed = () => document.getElementById('am-editor');
      const post = (n, v) => { try { window.webkit.messageHandlers[n].postMessage(v); } catch (e) {} };
      const boundary = () => ed().querySelector(':scope > .am-signature, :scope > .am-quote');
      const userNodes = () => { const out = []; for (const n of ed().childNodes) { if (n.nodeType === 1 && (n.classList.contains('am-signature') || n.classList.contains('am-quote'))) break; out.push(n); } return out; };
      const esc = (s) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const paras = (t) => t.split(/\\n{2,}/).map(p => '<p>' + esc(p).replace(/\\n/g,'<br>') + '</p>').join('');
      const state = () => {
        const q = (c) => { try { return document.queryCommandState(c); } catch (e) { return false; } };
        const sel = window.getSelection(); let n = sel && sel.anchorNode; let quote = false, link = false;
        while (n && n !== ed()) { if (n.nodeName === 'BLOCKQUOTE') quote = true; if (n.nodeName === 'A') link = true; n = n.parentNode; }
        post('state', { bold: q('bold'), italic: q('italic'), underline: q('underline'), ul: q('insertUnorderedList'), ol: q('insertOrderedList'), quote, link });
      };
      window.AM = {
        focus() { const e = ed(); e.focus(); const r = document.createRange(); r.setStart(e, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); },
        exec(cmd, arg) { ed().focus(); document.execCommand(cmd, false, arg); post('change', 1); state(); },
        link(url) { ed().focus(); if (getSelection().isCollapsed) document.execCommand('insertHTML', false, '<a href="' + esc(url) + '">' + esc(url) + '</a>'); else document.execCommand('createLink', false, url); post('change', 1); },
        clear() { ed().focus(); document.execCommand('removeFormat'); document.execCommand('unlink'); document.execCommand('formatBlock', false, 'p'); post('change', 1); state(); },
        html() { return ed().innerHTML; },
        text() { return ed().innerText; },
        userText() { const d = document.createElement('div'); userNodes().forEach(n => d.appendChild(n.cloneNode(true))); document.body.appendChild(d); const t = d.innerText; d.remove(); return t.trim(); },
        selectedText() { const s = getSelection(); return s && ed().contains(s.anchorNode) ? s.toString() : ''; },
        isEmpty() { return ed().innerText.trim().length === 0 && !ed().querySelector('img'); },
        setUserHTML(h) { userNodes().forEach(n => n.remove()); const t = document.createElement('div'); t.innerHTML = h; const b = boundary(); while (t.firstChild) ed().insertBefore(t.firstChild, b); post('change', 1); },
        appendUserText(t) { const tmp = document.createElement('div'); tmp.innerHTML = paras(t); const b = boundary(); while (tmp.firstChild) ed().insertBefore(tmp.firstChild, b); post('change', 1); },
        replaceSelection(t) { ed().focus(); document.execCommand('insertText', false, t); post('change', 1); },
        setSignature(h) {
          let s = ed().querySelector(':scope > .am-signature');
          if (h === null) { if (s) s.remove(); post('change', 1); return; }
          if (!s) { s = document.createElement('div'); s.className = 'am-signature'; const q = ed().querySelector(':scope > .am-quote'); ed().insertBefore(s, q); }
          s.innerHTML = h; post('change', 1);
        },
        replaceText(orig, rep) {
          const w = document.createTreeWalker(ed(), NodeFilter.SHOW_TEXT);
          while (w.nextNode()) {
            const node = w.currentNode; if (node.parentNode.closest('.am-signature, .am-quote')) continue;
            const i = node.data.indexOf(orig);
            if (i >= 0) { node.data = node.data.slice(0, i) + rep + node.data.slice(i + orig.length); post('change', 1); return true; }
          }
          return false;
        },
      };
      document.addEventListener('input', () => post('change', 1));
      document.addEventListener('selectionchange', state);
      post('ready', 1);
    })();
    """

    func makeCoordinator() -> Coordinator { Coordinator(controller) }

    func makeNSView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = false
        let ucc = cfg.userContentController
        for name in ["change", "state", "ready"] { ucc.add(context.coordinator, contentWorld: .defaultClient, name: name) }
        ucc.addUserScript(WKUserScript(source: Self.helper, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
        let web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = context.coordinator
        web.setValue(false, forKey: "drawsBackground")
        controller.web = web
        #if DEBUG
        EmailWebView.live.add(web)
        #endif
        let doc = "<!doctype html><html><head><meta charset=\"utf-8\"><style>\(Self.css)</style></head><body><div id=\"am-editor\" contenteditable=\"true\" data-placeholder=\"Write your email\">\(initialHTML)</div></body></html>"
        // Quoted mail can reference remote images: keep them blocked in the editor (they stay in the sent HTML).
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "am-block-remote", encodedContentRuleList: #"[{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}}]"#) { list, _ in
            if let list { ucc.add(list); web.loadHTMLString(doc, baseURL: nil) }
            else { web.loadHTMLString(doc.replacingOccurrences(of: initialHTML, with: EmailHTML.stripRemote(initialHTML)), baseURL: nil) }
        }
        return web
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}

    static func dismantleNSView(_ nsView: WKWebView, coordinator: Coordinator) {
        for name in ["change", "state", "ready"] { nsView.configuration.userContentController.removeScriptMessageHandler(forName: name, contentWorld: .defaultClient) }
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        let controller: EditorController
        init(_ c: EditorController) { controller = c }

        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
            MainActor.assumeIsolated {
                switch message.name {
                case "ready": controller.ready = true; controller.flushPending()
                case "change": controller.onChange()
                case "state":
                    if let d = message.body as? [String: Bool] {
                        let next = EditorController.FormatState(bold: d["bold"] ?? false, italic: d["italic"] ?? false, underline: d["underline"] ?? false,
                                               ul: d["ul"] ?? false, ol: d["ol"] ?? false, quote: d["quote"] ?? false, link: d["link"] ?? false)
                        // The browser reports the selection on every keystroke, and typing a word does not change
                        // whether bold is on. Assigning regardless told every view observing the controller to
                        // rebuild, once per character.
                        if next != controller.state { controller.state = next }
                    }
                default: break
                }
            }
        }

        /// Links inside the editor never navigate it.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            let scheme = action.request.url?.scheme?.lowercased() ?? ""
            decisionHandler(action.navigationType == .other && (scheme == "about" || scheme.isEmpty) ? .allow : .cancel)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    }
}
