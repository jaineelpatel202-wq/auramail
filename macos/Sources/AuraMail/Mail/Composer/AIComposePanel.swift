import SwiftUI

/// Composer AI panel (web AiPanel + WritingSuggestions): draft, rewrite, writing check. All AI runs on the AuraMail server.
struct AIComposePanel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let editor: EditorController
    let mode: String
    let relatedMessageId: String?
    let accountId: String?
    let files: [PendingFile]
    var autoInstruction: String?
    @Binding var subject: String
    let close: () -> Void

    @State private var instruction = ""
    @State private var tone = "professional"
    @State private var length = "medium"
    @State private var useFiles = true
    @State private var generating = false
    @State private var meta: String?
    @State private var rewriting: String?
    @State private var checking = false
    @State private var suggestions: [WritingSuggestion]?
    @State private var error: String?
    @State private var started = false

    private let rewrites: [(String, String)] = [("improve", "Improve"), ("shorten", "Shorten"), ("expand", "Expand"), ("formal", "More formal"),
                                                ("friendly", "Friendlier"), ("fix_grammar", "Fix grammar"), ("continue", "Continue")]

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Image(systemName: "sparkles").foregroundStyle(.white).font(.system(size: 12, weight: .bold))
                    .frame(width: 26, height: 26)
                    .background(LinearGradient(colors: [Color(hex: "0a84ff"), Color(hex: "5e5ce6"), Color(hex: "af52de")], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 8))
                Text("AI assistant").auraFont(14, .semibold)
                Spacer()
                IconButton(symbol: "xmark", help: "Close AI panel", size: 26, action: close)
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
            Rectangle().fill(Color.hairline).frame(height: 1)
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    draftSection
                    Rectangle().fill(Color.hairline).frame(height: 1)
                    rewriteSection
                    Rectangle().fill(Color.hairline).frame(height: 1)
                    checkSection
                    if let error { Text(error).auraFont(12).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true) }
                }
                .padding(14)
            }
        }
        .background(Color.glassStrong)
        .onAppear {
            tone = model.settings.ai.tone
            if !started, let a = autoInstruction { started = true; instruction = a; if !a.isEmpty { Task { await generate() } } }
        }
    }

    /* Draft */

    private var draftSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(mode == "new" ? "Write a draft" : "Draft a reply").auraFont(13, .semibold)
            ZStack(alignment: .topLeading) {
                TextEditor(text: $instruction)
                    .font(.system(size: 13)).scrollContentBackground(.hidden).padding(6).frame(height: 76)
                    .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 9)).overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Color.inputBorder))
                if instruction.isEmpty {
                    Text(mode == "new" ? "What should the email say? e.g. “Ask Priya to move our call to Thursday”" : "Optional: what should the reply say?")
                        .auraFont(12.5).foregroundStyle(.ink3).padding(.horizontal, 11).padding(.vertical, 8).allowsHitTesting(false)
                }
            }
            HStack {
                Text("Tone").auraFont(12).foregroundStyle(.ink2)
                MenuPicker(options: [("professional", "Professional"), ("friendly", "Friendly"), ("concise", "Concise"), ("formal", "Formal")], selection: tone, width: 150) { tone = $0 }
            }
            Segmented(options: [.init(value: "short", label: "Short"), .init(value: "medium", label: "Medium"), .init(value: "long", label: "Long")], selection: length, small: true) { length = $0 }
            if !files.compactMap(\.uploadId).isEmpty || mode == "forward" {
                Toggle("Read attached files for context", isOn: $useFiles).toggleStyle(.checkbox).auraFont(12)
            }
            AsyncButton(title: generating ? "Writing…" : "Generate", symbol: "wand.and.stars", kind: .primary, size: .small, fullWidth: true, busy: generating) { await generate() }
            if let meta { Text(meta).auraFont(11.5).foregroundStyle(.ink3) }
        }
    }

    private func generate() async {
        generating = true; error = nil
        defer { generating = false }
        var body: [String: Any] = ["mode": mode, "tone": tone, "length": length]
        if let relatedMessageId { body["messageId"] = relatedMessageId }
        if let accountId { body["accountId"] = accountId }
        let instr = instruction.trimmingCharacters(in: .whitespacesAndNewlines)
        if !instr.isEmpty { body["instruction"] = instr }
        let current = await editor.userText()
        if !current.isEmpty { body["currentDraft"] = current }
        if useFiles {
            let ups = files.compactMap(\.uploadId)
            if !ups.isEmpty { body["uploadIds"] = ups }
            let fwd = files.compactMap { f -> String? in if case .forward(let m, let a) = f.ref, m == relatedMessageId { return a }; return nil }
            if !fwd.isEmpty { body["attachmentIds"] = fwd }
        }
        do {
            let r = try await model.api.aiDraft(body)
            editor.setUserHTML(r.html)
            if let s = r.subject, !s.isEmpty, subject.trimmingCharacters(in: .whitespaces).isEmpty { subject = s }
            meta = "\(r.provider)\(r.cached ? " · cached" : "")\(r.usedAttachments.isEmpty ? "" : " · read \(r.usedAttachments.count) file\(r.usedAttachments.count == 1 ? "" : "s")")"
        } catch { self.error = error.localizedDescription }
    }

    /* Rewrite */

    private var rewriteSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Rewrite").auraFont(13, .semibold)
            Text("Uses the selected text, or your whole message when nothing is selected.").auraFont(11.5).foregroundStyle(.ink3).fixedSize(horizontal: false, vertical: true)
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                ForEach(rewrites, id: \.0) { r in
                    AsyncButton(title: r.1, size: .small, fullWidth: true, busy: rewriting == r.0) { await rewrite(r.0) }
                        .disabled(rewriting != nil && rewriting != r.0)
                }
            }
        }
    }

    private func rewrite(_ action: String) async {
        rewriting = action; error = nil
        defer { rewriting = nil }
        let selection = action == "continue" ? "" : (await editor.selectedText()).trimmingCharacters(in: .whitespacesAndNewlines)
        let source = selection.isEmpty ? await editor.userText() : selection
        guard !source.isEmpty else { error = "Write something first."; return }
        do {
            let r = try await model.api.aiRewrite(text: source, action: action)
            if !selection.isEmpty { editor.replaceSelection(r.text) }
            else if action == "continue" {
                // The server may return the full text or only the continuation.
                let addition = r.text.hasPrefix(source) ? String(r.text.dropFirst(source.count)) : r.text
                editor.appendUserText(addition.trimmingCharacters(in: .whitespacesAndNewlines))
            } else {
                editor.setUserHTML(r.text.components(separatedBy: "\n\n").map { "<p>" + EmailHTML.escape($0).replacingOccurrences(of: "\n", with: "<br>") + "</p>" }.joined())
            }
        } catch { self.error = error.localizedDescription }
    }

    /* Writing check */

    private var checkSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Writing check").auraFont(13, .semibold)
                Spacer()
                if let s = suggestions, s.count > 1 { Button("Apply all") { Task { await applyAll() } }.buttonStyle(.plain).auraFont(12, .semibold).foregroundStyle(t.accentText) }
            }
            if !model.settings.ai.writingAssist {
                Text("The writing assistant is off. Turn it on in Settings → Private AI.").auraFont(12).foregroundStyle(.ink3)
            }
            AsyncButton(title: "Check spelling & grammar", symbol: "text.badge.checkmark", size: .small, fullWidth: true, busy: checking) { await check() }
            if let s = suggestions {
                if s.isEmpty {
                    Label("Looks good — no suggestions.", systemImage: "checkmark.circle.fill").auraFont(12.5).foregroundStyle(.success)
                }
                ForEach(s) { sug in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Pill(text: sug.kind.capitalized, tone: sug.kind == "spelling" || sug.kind == "grammar" ? .danger : .info)
                            Text(sug.message).auraFont(12).foregroundStyle(.ink2).lineLimit(2)
                        }
                        HStack(spacing: 6) {
                            Text(sug.original).strikethrough().foregroundStyle(.ink).padding(.horizontal, 5).background(Color.danger.opacity(0.1), in: RoundedRectangle(cornerRadius: 5))
                            Image(systemName: "arrow.right").auraFont(10).foregroundStyle(.ink3)
                            Text(sug.replacement.isEmpty ? "(remove)" : sug.replacement).fontWeight(.semibold).padding(.horizontal, 5).background(Color.success.opacity(0.12), in: RoundedRectangle(cornerRadius: 5))
                        }
                        .auraFont(12.5)
                        HStack {
                            Button("Apply") { Task { await apply(sug) } }.auraButton(.primary, .small)
                            Button("Dismiss") { suggestions?.removeAll { $0.id == sug.id } }.auraButton(.ghost, .small)
                        }
                    }
                    .padding(10).card(10)
                }
            }
        }
    }

    private func check() async {
        checking = true; error = nil
        defer { checking = false }
        let text = await editor.userText()
        guard !text.isEmpty else { error = "Write something first."; return }
        do { suggestions = try await model.api.writingCheck(text) } catch { self.error = error.localizedDescription }
    }

    private func apply(_ s: WritingSuggestion) async {
        if await editor.applySuggestion(s.original, s.replacement) { suggestions?.removeAll { $0.id == s.id } }
        else { error = "That text has changed — run the check again." }
    }

    private func applyAll() async {
        for s in suggestions ?? [] { _ = await editor.applySuggestion(s.original, s.replacement) }
        suggestions = []
    }
}
