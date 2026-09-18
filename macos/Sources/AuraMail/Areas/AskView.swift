import SwiftUI

/// Ask AI (web features/ask): ask questions about your mail; answers cite the emails they came from.
struct AskView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var conversations: [AskConversation] = []
    @State private var current: AskConversation?
    @State private var question = ""
    @State private var accountId: String?
    @State private var pending: String?
    @State private var error: String?
    @State private var status: AIStatus?
    @State private var confirm: ConfirmRequest?

    private let examples: [(String, String)] = [
        ("clock", "When did I last receive an email from …?"),
        ("globe", "How many emails did I get from acme-corp.com this month?"),
        ("quote.bubble", "Summarise what Priya said about the budget"),
        ("doc.text", "Which invoices are due this month?"),
    ]

    var body: some View {
        HStack(spacing: 10) {
            rail.frame(width: 250).glass(20)
            VStack(spacing: 0) {
                if let status, !status.available {
                    Callout(symbol: "exclamationmark.triangle.fill", title: "The AI engine isn’t reachable", tone: .warning) {
                        Text("\(status.note ?? "Check Settings → Private AI.") Answers may fall back to simple search.")
                    }
                    .padding(14)
                }
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            if current == nil && pending == nil { hero } else { thread }
                            Color.clear.frame(height: 1).id("bottom")
                        }
                        .padding(24)
                        .frame(maxWidth: 860, alignment: .leading)
                        .frame(maxWidth: .infinity)
                    }
                    .onChange(of: pending) { withAnimation { proxy.scrollTo("bottom") } }
                    .onChange(of: current?.messages.count) { withAnimation { proxy.scrollTo("bottom") } }
                }
                composer
            }
            .glass(20)
        }
        .confirmation($confirm)
        .debugHook(model) { a in if a == "ask-demo" { question = "Which invoices are due this month?"; Task { await send() } } }
        .task {
            await loadList()
            status = try? await model.api.aiStatus()
        }
    }

    /* Rail */

    private var rail: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Ask AI").auraFont(18, .bold)
                Spacer()
                IconButton(symbol: "square.and.pencil", help: "New question", tint: t.accentText) { current = nil; question = ""; error = nil }
            }
            .padding(.horizontal, 14).padding(.top, 14).padding(.bottom, 8)
            ScrollView {
                VStack(spacing: 2) {
                    if conversations.isEmpty {
                        Text("Your questions and answers appear here.").auraFont(12).foregroundStyle(.ink3).padding(12)
                    }
                    ForEach(conversations) { c in
                        let on = current?.id == c.id
                        HoverRow { hover in
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(c.title).auraFont(13, on ? .semibold : .medium).foregroundStyle(on ? Color.white : Color.ink).lineLimit(2)
                                    Text(timeAgo(c.updatedAt)).auraFont(11).foregroundStyle(on ? Color.white.opacity(0.85) : Color.ink3)
                                }
                                Spacer(minLength: 4)
                                if hover { IconButton(symbol: "trash", help: "Delete conversation", tint: on ? .white : nil, size: 22) { askDelete(c) } }
                            }
                            .padding(.horizontal, 10).padding(.vertical, 8)
                            .background(on ? AnyShapeStyle(t.accent) : AnyShapeStyle(Color.clear), in: RoundedRectangle(cornerRadius: 10))
                            .contentShape(Rectangle())
                            .onTapGesture { Task { await open(c.id) } }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
                .padding(.horizontal, 8).padding(.bottom, 10)
            }
        }
        .padding(.top, 30)
    }

    /* Empty state */

    private var hero: some View {
        VStack(spacing: 18) {
            ZStack {
                Circle().fill(t.accentSoft).frame(width: 84, height: 84)
                Image(systemName: "sparkles").font(.system(size: 32, weight: .semibold)).foregroundStyle(t.accentText)
            }
            VStack(spacing: 6) {
                Text("Ask anything about your mail").auraFont(24, .bold)
                Text("Answers come from your own emails and link back to them. Everything runs privately on your AuraMail server.")
                    .auraFont(13.5).foregroundStyle(.ink2).multilineTextAlignment(.center).frame(maxWidth: 460)
            }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                ForEach(examples, id: \.1) { e in
                    Button { question = e.1.replacingOccurrences(of: "…", with: "") } label: {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: e.0).auraFont(14, .semibold).foregroundStyle(t.accentText).frame(width: 20)
                            Text(e.1).auraFont(13).foregroundStyle(.ink).multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .card(12).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .frame(maxWidth: 620)
        }
        .frame(maxWidth: .infinity).padding(.top, 50)
    }

    /* Thread */

    @ViewBuilder private var thread: some View {
        ForEach(Array((current?.messages ?? []).enumerated()), id: \.offset) { _, m in
            if m.role == "user" { userBubble(m.content) } else { answer(m.content, m.references ?? []) }
        }
        if let pending {
            userBubble(pending)
            HStack(spacing: 10) {
                ThinkingDots()
                Text("Searching your mail…").auraFont(13).foregroundStyle(.ink2)
            }
            .padding(14).card(14)
        }
        if let error { Label(error, systemImage: "exclamationmark.circle.fill").auraFont(13).foregroundStyle(.danger) }
    }

    private func userBubble(_ text: String) -> some View {
        HStack {
            Spacer(minLength: 80)
            Text(text).auraFont(13.5).foregroundStyle(.white).padding(.horizontal, 14).padding(.vertical, 10)
                .background(t.accent, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .textSelection(.enabled)
        }
    }

    private func answer(_ md: String, _ refs: [AskReference]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "sparkles").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
                    .frame(width: 26, height: 26)
                    .background(LinearGradient(colors: [Color(hex: "0a84ff"), Color(hex: "5e5ce6"), Color(hex: "af52de")], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 8))
                MarkdownView(text: md)
            }
            if !refs.isEmpty {
                Text("SOURCES").auraFont(10.5, .bold).foregroundStyle(.ink3).padding(.leading, 36)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 230), spacing: 8)], spacing: 8) {
                    ForEach(Array(refs.enumerated()), id: \.element.id) { i, r in
                        Button { model.area = .mail; model.selectedThread = r.threadId } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 6) {
                                    Text("\(i + 1)").auraFont(10.5, .bold).foregroundStyle(t.accentText).frame(width: 18, height: 18).background(t.accentSoft, in: Circle())
                                    Text(r.from.display).auraFont(12.5, .semibold).foregroundStyle(.ink).lineLimit(1)
                                    Spacer(minLength: 2)
                                    Text(shortDate(r.date)).auraFont(11).foregroundStyle(.ink3)
                                }
                                Text(r.subject.isEmpty ? "(no subject)" : r.subject).auraFont(12.5, .medium).foregroundStyle(.ink).lineLimit(1)
                                Text(r.snippet).auraFont(11.5).foregroundStyle(.ink2).lineLimit(2)
                            }
                            .padding(10).frame(maxWidth: .infinity, alignment: .leading).card(12).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .help("Open this email")
                    }
                }
                .padding(.leading, 36)
            }
        }
    }

    /* Composer */

    private var composer: some View {
        VStack(spacing: 8) {
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Ask about your mail…", text: $question, axis: .vertical)
                    .textFieldStyle(.plain).auraFont(14).lineLimit(1...5)
                    .onSubmit { Task { await send() } }
                    .padding(.horizontal, 12).padding(.vertical, 10)
                    .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 14))
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.inputBorder))
                AsyncButton(title: "Ask", symbol: "arrow.up", kind: .primary, busy: pending != nil) { await send() }
                    .disabled(question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            HStack(spacing: 6) {
                Image(systemName: "tray.2").auraFont(11).foregroundStyle(.ink3)
                MenuPicker(options: [("", "All accounts")] + model.accounts.map { ($0.id, $0.title) }, selection: accountId ?? "", width: 200) { accountId = $0.isEmpty ? nil : $0 }
                Spacer()
                Text("Answers use only your mail on this server.").auraFont(11.5).foregroundStyle(.ink3)
            }
        }
        .padding(14)
        .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
    }

    /* Logic */

    private func loadList() async { if let c = try? await model.api.askConversations() { conversations = c } }

    private func open(_ id: String) async {
        do { current = try await model.api.askConversation(id); error = nil } catch { self.error = error.localizedDescription }
    }

    private func send() async {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, pending == nil else { return }
        pending = q; question = ""; error = nil
        defer { pending = nil }
        do {
            let r = try await model.api.ask(question: q, conversationId: current?.id, accountId: accountId)
            current = try await model.api.askConversation(r.conversationId)
            await loadList()
        } catch {
            self.error = error.localizedDescription
            question = q
        }
    }

    private func askDelete(_ c: AskConversation) {
        confirm = ConfirmRequest(title: "Delete this conversation?", message: "“\(c.title)” and its answers are removed from your server.", confirmLabel: "Delete", destructive: true) {
            Task {
                try? await model.api.deleteAskConversation(c.id)
                if current?.id == c.id { current = nil }
                await loadList()
            }
        }
    }
}

struct ThinkingDots: View {
    @State private var on = false
    var body: some View {
        HStack(spacing: 4) {
            ForEach(0..<3, id: \.self) { i in
                Circle().fill(.tint).frame(width: 7, height: 7)
                    .opacity(on ? 1 : 0.3)
                    .animation(.easeInOut(duration: 0.6).repeatForever().delay(Double(i) * 0.2), value: on)
            }
        }
        .onAppear { on = true }
    }
}

/// Small Markdown renderer for AI answers: headings, bullet/numbered lists, code blocks, quotes, and inline
/// bold/italic/code/links (via AttributedString).
struct MarkdownView: View {
    let text: String

    private enum Block: Hashable { case heading(Int, String), bullet(String, Int), numbered(String, String), code(String), quote(String), para(String) }

    private var blocks: [Block] {
        var out: [Block] = [], para: [String] = [], code: [String]? = nil
        func flush() { if !para.isEmpty { out.append(.para(para.joined(separator: " "))); para = [] } }
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                if let c = code { out.append(.code(c.joined(separator: "\n"))); code = nil } else { flush(); code = [] }
                continue
            }
            if code != nil { code!.append(raw); continue }
            if line.isEmpty { flush(); continue }
            if let m = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
                flush(); out.append(.heading(line[m].filter { $0 == "#" }.count, String(line[m.upperBound...])))
            } else if let m = raw.range(of: #"^\s*[-*•]\s+"#, options: .regularExpression) {
                flush(); out.append(.bullet(String(raw[m.upperBound...]), raw.prefix { $0 == " " }.count / 2))
            } else if let m = line.range(of: #"^\d+[.)]\s+"#, options: .regularExpression) {
                flush(); out.append(.numbered(String(line[m].filter(\.isNumber)), String(line[m.upperBound...])))
            } else if line.hasPrefix(">") {
                flush(); out.append(.quote(String(line.dropFirst()).trimmingCharacters(in: .whitespaces)))
            } else {
                para.append(line)
            }
        }
        if let c = code { out.append(.code(c.joined(separator: "\n"))) }
        flush()
        return out
    }

    private func inline(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                switch b {
                case .heading(let level, let s): Text(inline(s)).auraFont(level <= 2 ? 16 : 14.5, .bold).padding(.top, 4)
                case .bullet(let s, let depth):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text("•").foregroundStyle(.tint); Text(inline(s)) }.padding(.leading, CGFloat(depth) * 14)
                case .numbered(let n, let s):
                    HStack(alignment: .firstTextBaseline, spacing: 8) { Text("\(n).").monospacedDigit().foregroundStyle(.ink2); Text(inline(s)) }
                case .code(let s):
                    Text(s).font(.system(size: 12, design: .monospaced)).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.washActive, in: RoundedRectangle(cornerRadius: 8))
                case .quote(let s):
                    Text(inline(s)).foregroundStyle(.ink2).padding(.leading, 10).overlay(alignment: .leading) { Rectangle().fill(Color.hairline).frame(width: 3) }
                case .para(let s): Text(inline(s))
                }
            }
        }
        .auraFont(13.5)
        .foregroundStyle(.ink)
        .textSelection(.enabled)
        .tint(Color.accentColor)
        .fixedSize(horizontal: false, vertical: true)
    }
}
