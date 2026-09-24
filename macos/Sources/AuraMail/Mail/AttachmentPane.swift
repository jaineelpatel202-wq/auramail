import SwiftUI
import AppKit
import PDFKit
import WebKit

/// What the preview pane is showing: an attachment, and the message it belongs to.
struct AttachmentTarget: Identifiable, Hashable {
    let messageId: String
    let attachment: AttachmentMeta
    var id: String { messageId + "/" + attachment.id }
}

/// Reads an attachment inside the app, beside the conversation, instead of handing it to Quick Look in a window of
/// its own. Quick Look floats above everything and cannot be used while typing a reply, which is the whole point of
/// opening the file in the first place.
///
/// Images and PDFs are rendered from their bytes. Everything the server can decode — Word, RTF, spreadsheets, CSV,
/// plain text — comes back from `/attachments/:id/:id/preview` already converted, so no document app is involved.
struct AttachmentPane: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let target: AttachmentTarget
    /// Nil hides the prev/next control (the composer's side-by-side view shows one file).
    var siblings: [AttachmentTarget] = []
    var onSelect: ((AttachmentTarget) -> Void)?
    let onClose: () -> Void

    @State private var preview: AttachmentPreview?
    @State private var data: Data?
    @State private var error: String?
    @State private var loading = true

    private var index: Int? { siblings.firstIndex(of: target) }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            Group {
                if loading {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let error {
                    ErrorState(title: "Couldn’t open this file", message: error) { load() }
                } else {
                    content
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(t.solid ? Color.solidPanel : Color.glassStrong)
        .task(id: target.id) { load() }
    }

    private var header: some View {
        HStack(spacing: 8) {
            Image(systemName: symbol).auraFont(13).foregroundStyle(t.accentText)
            VStack(alignment: .leading, spacing: 1) {
                Text(target.attachment.filename).auraFont(13, .semibold).foregroundStyle(.ink).lineLimit(1).truncationMode(.middle)
                Text(fileSize(target.attachment.size) + (preview?.truncated == true ? " · shortened to preview" : ""))
                    .auraFont(11).foregroundStyle(.ink3).lineLimit(1)
            }
            Spacer(minLength: 6)
            if siblings.count > 1, let i = index {
                IconButton(symbol: "chevron.left", help: "Previous file", size: 24) { onSelect?(siblings[(i - 1 + siblings.count) % siblings.count]) }
                Text("\(i + 1)/\(siblings.count)").auraFont(11).foregroundStyle(.ink3).monospacedDigit()
                IconButton(symbol: "chevron.right", help: "Next file", size: 24) { onSelect?(siblings[(i + 1) % siblings.count]) }
            }
            IconButton(symbol: "arrowshape.turn.up.left", help: "Reply with this file in view", size: 24) { reply() }
            IconButton(symbol: "square.and.arrow.down", help: "Save As…", size: 24) { save() }
            IconButton(symbol: "macwindow.on.rectangle", help: "Open in Quick Look", size: 24) { quickLook() }
            IconButton(symbol: "xmark", help: "Close (Esc)", size: 24) { onClose() }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    @ViewBuilder private var content: some View {
        switch preview?.kind {
        case "image":
            if let data, let image = NSImage(data: data) {
                ScrollView([.horizontal, .vertical]) {
                    Image(nsImage: image).resizable().scaledToFit().frame(maxWidth: .infinity)
                }
            } else { unsupported }
        case "pdf":
            if let data, let doc = PDFDocument(data: data) { PDFPane(document: doc) } else { unsupported }
        case "html":
            DocumentWebView(html: preview?.html ?? "", dark: t.dark && model.settings.appearance.emailBodyTheme == "adaptive")
        case "text":
            ScrollView {
                Text(preview?.text ?? "").auraFont(12.5, design: .monospaced).foregroundStyle(.ink)
                    .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(14)
            }
        case "table":
            SheetPane(sheets: preview?.sheets ?? [])
        default:
            unsupported
        }
    }

    private var unsupported: some View {
        EmptyState(symbol: "doc", title: "No preview for this file",
                   message: "AuraMail can’t show \(target.attachment.filename) inside the app. Save it, or open it in Quick Look.") {
            HStack {
                Button("Save As…") { save() }.auraButton(.secondary, .small)
                Button("Quick Look") { quickLook() }.auraButton(.secondary, .small)
            }
        }
    }

    private var symbol: String {
        switch preview?.kind {
        case "image": return "photo"
        case "pdf": return "doc.richtext"
        case "table": return "tablecells"
        case "text": return "doc.plaintext"
        case "html": return "doc.text"
        default: return "paperclip"
        }
    }

    private func load() {
        loading = true
        error = nil
        Task {
            defer { loading = false }
            do {
                let p = try await model.api.attachmentPreview(target.messageId, target.attachment.id)
                preview = p
                // Images and PDFs render from the real bytes; everything else is already decoded server-side.
                if p.kind == "image" || p.kind == "pdf" {
                    data = try await model.api.bytes(model.api.attachmentURL(target.messageId, target.attachment.id)).0
                } else {
                    data = nil
                }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func reply() {
        model.replyWithAttachmentInView(messageId: target.messageId, attachment: target.attachment)
    }

    private func save() {
        Task {
            do {
                let bytes = try await model.api.bytes(model.api.attachmentURL(target.messageId, target.attachment.id, disposition: "attachment")).0
                let panel = NSSavePanel()
                panel.nameFieldStringValue = target.attachment.filename
                guard panel.runModal() == .OK, let url = panel.url else { return }
                try Quarantine.write(bytes, to: url, options: .atomic)
                model.show("Saved “\(target.attachment.filename)”")
            } catch { model.show(error.localizedDescription) }
        }
    }

    private func quickLook() {
        Task {
            do {
                let bytes = try await model.api.bytes(model.api.attachmentURL(target.messageId, target.attachment.id, disposition: "attachment")).0
                let url = TempFiles.dir.appendingPathComponent(target.attachment.filename.replacingOccurrences(of: "/", with: "_"))
                try Quarantine.write(bytes, to: url, options: .atomic)
                NSWorkspace.shared.open(url)
            } catch { model.show(error.localizedDescription) }
        }
    }
}

/// PDFKit renders in-process — no Preview.app, no separate window.
private struct PDFPane: NSViewRepresentable {
    let document: PDFDocument
    func makeNSView(context: Context) -> PDFView {
        let v = PDFView()
        v.autoScales = true
        v.displayMode = .singlePageContinuous
        v.displayDirection = .vertical
        v.backgroundColor = .clear
        return v
    }
    func updateNSView(_ v: PDFView, context: Context) {
        if v.document !== document { v.document = document }
    }
}

/// Word and RTF come back as sanitized HTML. Shown with JavaScript off and every remote load refused, the same
/// rules email bodies get — a document from a stranger is no more trustworthy than the message that carried it.
private struct DocumentWebView: NSViewRepresentable {
    let html: String
    let dark: Bool

    func makeNSView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = false
        cfg.websiteDataStore = .nonPersistent()
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.navigationDelegate = context.coordinator
        v.setValue(false, forKey: "drawsBackground")
        return v
    }

    func updateNSView(_ v: WKWebView, context: Context) {
        guard context.coordinator.rendered != html || context.coordinator.dark != dark else { return }
        context.coordinator.rendered = html
        context.coordinator.dark = dark
        v.loadHTMLString(page, baseURL: nil)
    }

    private var page: String {
        let fg = dark ? "#e8eaf0" : "#12141a"
        let bg = dark ? "#1b1d25" : "#ffffff"
        return """
        <!doctype html><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <style>
          html,body{margin:0;background:\(bg);color:\(fg);}
          body{padding:22px 26px;font:14px/1.6 -apple-system,'SF Pro Text',sans-serif;}
          img{max-width:100%;height:auto}
          table{border-collapse:collapse;max-width:100%}
          td,th{border:1px solid rgba(128,128,128,.4);padding:4px 8px}
          a{color:#2f6fed}
        </style>
        \(html)
        """
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var rendered: String?
        var dark = false
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            // Only the document we loaded ourselves; a click goes to the browser, nothing loads in place.
            if action.navigationType == .linkActivated, let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(action.request.url?.scheme == "about" ? .allow : .cancel)
        }
    }
}

/// Spreadsheets and CSVs arrive as rows, so they are shown as a table rather than handed to Excel.
private struct SheetPane: View {
    let sheets: [AttachmentPreview.Sheet]
    @State private var picked = 0
    @Environment(\.aura) private var t

    var body: some View {
        VStack(spacing: 0) {
            if sheets.count > 1 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(Array(sheets.enumerated()), id: \.offset) { i, s in
                            Button { picked = i } label: {
                                Text(s.name.isEmpty ? "Sheet \(i + 1)" : s.name)
                                    .auraFont(12, picked == i ? .semibold : .medium)
                                    .foregroundStyle(picked == i ? Color.white : Color.ink2)
                                    .padding(.horizontal, 10).frame(height: 24)
                                    .background(picked == i ? AnyShapeStyle(t.accent) : AnyShapeStyle(Color.washActive), in: Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                }
                Divider()
            }
            if let sheet = sheets.indices.contains(picked) ? sheets[picked] : sheets.first {
                ScrollView([.horizontal, .vertical]) {
                    Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                        ForEach(Array(sheet.rows.enumerated()), id: \.offset) { r, row in
                            GridRow {
                                ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                                    Text(cell)
                                        .auraFont(12, r == 0 ? .semibold : .regular)
                                        .foregroundStyle(r == 0 ? Color.ink : Color.ink2)
                                        .lineLimit(1)
                                        .padding(.horizontal, 9).padding(.vertical, 5)
                                        .frame(minWidth: 70, alignment: .leading)
                                        .background(r == 0 ? Color.washActive : Color.clear)
                                }
                            }
                        }
                    }
                    .padding(.bottom, 12)
                }
            } else {
                EmptyState(symbol: "tablecells", title: "Empty spreadsheet", message: "There are no rows to show.")
            }
        }
    }
}
