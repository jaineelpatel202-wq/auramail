import SwiftUI
import UniformTypeIdentifiers

/// AI assist card at the top of a conversation (web AiAssist): summary with key points and action items,
/// smart reply suggestions, and "Draft reply with AI". Everything runs on the AuraMail server.
struct AIAssistCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let message: MessageDetail
    let threadId: String
    let messageCount: Int
    @State private var open = true
    @State private var summary: AISummary?
    @State private var summarizing = false
    @State private var summaryError: String?
    @State private var suggestions: [ReplySuggestion]?
    @State private var suggestionsError = false
    @State private var commands: [ReplyCommand] = []
    @State private var running: String?
    @State private var asking = false
    @State private var ask = ""
    /// False once this card is gone, so a slow answer cannot open a composer over something else.
    @State private var live = true

    private var suggestionsEnabled: Bool { model.settings.ai.smartSuggestions && !message.isOutgoing && message.isDraft != true && message.isSpam != true }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "sparkles").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
                    .frame(width: 28, height: 28)
                    .background(LinearGradient(colors: [Color(hex: "0a84ff"), Color(hex: "5e5ce6"), Color(hex: "af52de")], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 9))
                Button { withAnimation(t.spring) { open.toggle() } } label: {
                    HStack(spacing: 5) {
                        Text("AI assist").auraFont(13.5, .semibold).foregroundStyle(.ink)
                        Image(systemName: "chevron.down").auraFont(10, .bold).foregroundStyle(.ink3).rotationEffect(.degrees(open ? 0 : -90))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                Spacer()
                AsyncButton(title: "Summarize", symbol: "list.bullet.clipboard", kind: .ghost, size: .small, busy: summarizing) { await summarize() }
                Button { model.compose = aiReply() } label: { Label("Draft reply with AI", systemImage: "wand.and.stars") }
                    .auraButton(.ghost, .small).foregroundStyle(t.accentText)
                    .disabled(message.isDraft == true)
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
            if open {
                VStack(alignment: .leading, spacing: 14) {
                    if summarizing && summary == nil { HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Reading the conversation…").auraFont(12.5).foregroundStyle(.ink2) } }
                    if let summaryError { Text(summaryError).auraFont(12.5).foregroundStyle(.danger) }
                    if let s = summary { summaryBlock(s) }
                    if suggestionsEnabled { suggestionsBlock }
                    if !message.isOutgoing && message.isDraft != true { commandRow }
                }
                .padding(.horizontal, 12).padding(.bottom, 12)
                .transition(.opacity)
            }
        }
        .background(Color.glassStrong, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.hairline))
        .debugHook(model) { a in if a == "summarize" { Task { await summarize() } } }
        .onDisappear { live = false }
        .task(id: message.id) {
            guard suggestionsEnabled else { return }
            do { suggestions = try await model.api.suggestions(messageId: message.id) } catch { suggestionsError = true }
        }
    }

    private func summaryBlock(_ s: AISummary) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(s.summary).auraFont(13.5).foregroundStyle(.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            if !s.keyPoints.isEmpty { list("Key points", s.keyPoints, "circle.fill") }
            if !s.actionItems.isEmpty { list("Action items", s.actionItems, "checkmark.circle") }
        }
        .padding(12)
        .background(t.accentSoft.opacity(0.5), in: RoundedRectangle(cornerRadius: 12))
    }

    private func list(_ title: String, _ items: [String], _ symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title.uppercased()).auraFont(10.5, .bold).foregroundStyle(.ink3)
            ForEach(items, id: \.self) { item in
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Image(systemName: symbol).font(.system(size: symbol == "circle.fill" ? 5 : 11, weight: .semibold)).foregroundStyle(t.accentText)
                    Text(item).auraFont(13).foregroundStyle(.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                }
            }
        }
    }

    @ViewBuilder private var suggestionsBlock: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text("SUGGESTED REPLIES").auraFont(10.5, .bold).foregroundStyle(.ink3)
            if let s = suggestions {
                if s.isEmpty { Text("No suggestions for this message.").auraFont(12).foregroundStyle(.ink3) }
                FlowLayout(spacing: 7) {
                    ForEach(s) { sug in
                        Button { use(sug) } label: {
                            HStack(spacing: 5) {
                                if sug.source == "learned" { Text("LEARNED").auraFont(9, .heavy).foregroundStyle(t.accentText).padding(.horizontal, 5).frame(height: 15).background(Color.glassStrong, in: Capsule()) }
                                else { Image(systemName: sug.source == "ai" ? "sparkles" : "pencil.line").auraFont(11).foregroundStyle(sug.source == "ai" ? t.accentText : Color.ink3) }
                                Text(sug.label.isEmpty ? sug.text : sug.label).auraFont(12.5, .medium).foregroundStyle(.ink).lineLimit(1)
                            }
                            .padding(.horizontal, 11).frame(height: 30)
                            .background(sug.source == "learned" ? t.accentSoft : Color.inputFill, in: Capsule())
                            .overlay(Capsule().strokeBorder(sug.source == "learned" ? t.accent.opacity(0.3) : Color.inputBorder))
                            .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .help(sug.text)
                    }
                }
            } else if suggestionsError {
                Text("Suggestions unavailable right now.").auraFont(12).foregroundStyle(.ink3)
            } else {
                HStack(spacing: 7) { ForEach([150, 110, 170], id: \.self) { w in Capsule().fill(Color.washActive).frame(width: CGFloat(w), height: 30) } }
            }
        }
    }

    /// Tell the reply what to do, rather than write it from nothing. Each command is written in the user's own
    /// voice, and works with no model installed.
    private var commandRow: some View {
        VStack(alignment: .leading, spacing: 7) {
            FlowLayout(spacing: 6) {
                ForEach(commands) { c in
                    Button { run(c.id) } label: {
                        HStack(spacing: 4) {
                            if running == c.id { ProgressView().controlSize(.small).scaleEffect(0.6).frame(width: 11, height: 11) }
                            Text(c.label).auraFont(12, .medium).foregroundStyle(.ink2)
                        }
                        .padding(.horizontal, 10).frame(height: 26)
                        .background(Color.washActive, in: Capsule())
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .help(c.hint)
                    .disabled(running != nil)
                }
                Button { withAnimation(t.spring) { asking.toggle() } } label: {
                    Text("Tell it what to say…").auraFont(12, .semibold).foregroundStyle(t.accentText)
                        .padding(.horizontal, 8).frame(height: 26).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if asking {
                HStack(spacing: 7) {
                    TextField("e.g. tell them I’m on leave until the 4th", text: $ask)
                        .textFieldStyle(.plain).auraFont(12.5).foregroundStyle(.ink)
                        .padding(.horizontal, 10).frame(height: 28)
                        .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.inputBorder))
                        .onSubmit { if !ask.trimmingCharacters(in: .whitespaces).isEmpty { run(ask) } }
                    Button("Write it") { run(ask) }
                        .auraButton(.primary, .small)
                        .disabled(ask.trimmingCharacters(in: .whitespaces).isEmpty || running != nil)
                }
            }
        }
        .task {
            if commands.isEmpty { commands = (try? await model.api.replyCommands()) ?? [] }
        }
    }

    /// Put a suggestion in the composer, and park it so that whatever is finally sent becomes the lesson.
    private func use(_ sug: ReplySuggestion) {
        model.compose = suggestionReply(sug)
        Task { await model.api.suggestionUsed(messageId: message.id, text: sug.text, source: sug.source) }
    }

    private func run(_ command: String) {
        let text = command.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty, running == nil else { return }
        running = text
        Task {
            defer { running = nil }
            do {
                let draft = try await model.api.runCommand(text, messageId: message.id, accountId: message.accountId)
                guard live else { return }
                var reply = replyDraft(model, message, "reply")
                reply.initialHtml = paragraphs(draft.text)
                model.compose = reply
                asking = false
                ask = ""
            } catch {
                model.show(error.localizedDescription)
            }
        }
    }

    private func summarize() async {
        summarizing = true; summaryError = nil
        defer { summarizing = false }
        withAnimation(t.spring) { open = true }
        do {
            let s = try await model.api.summarize(threadId: messageCount > 1 ? threadId : nil, messageId: messageCount > 1 ? nil : message.id)
            withAnimation(t.spring) { summary = s }
        } catch { summaryError = error.localizedDescription }
    }

    private func suggestionReply(_ s: ReplySuggestion) -> ComposeDraft {
        var d = replyDraft(model, message, "reply")
        d.initialHtml = paragraphs(s.text)
        return d
    }

    /// Plain text from the server into the editor's paragraphs, escaped.
    private func paragraphs(_ text: String) -> String {
        text.components(separatedBy: "\n\n")
            .map { "<p>" + EmailHTML.escape($0).replacingOccurrences(of: "\n", with: "<br>") + "</p>" }
            .joined()
    }

    private func aiReply() -> ComposeDraft {
        var d = replyDraft(model, message, "reply")
        d.aiInstruction = ""
        return d
    }
}

/// Detected calendar event (POST /ai/extract-event) with add-to-calendar and .ics (web EventSuggestion).
struct EventSuggestionCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let message: MessageDetail
    @State private var event: CalendarEventDraft?
    @State private var busy: String?
    @State private var dismissed = false

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 0)   // gives the task a view to run on before an event is found
            if let ev = event, !dismissed {
                HStack(alignment: .top, spacing: 12) {
                    VStack(spacing: 0) {
                        Text(month(ev.start)).auraFont(10, .bold).foregroundStyle(.white).frame(maxWidth: .infinity).frame(height: 16).background(Color.danger)
                        Text(day(ev.start)).auraFont(19, .bold).foregroundStyle(.ink).frame(maxHeight: .infinity)
                    }
                    .frame(width: 44, height: 48).background(Color.glassStrong).clipShape(RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Color.hairline))
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Add to your calendar?").auraFont(11, .bold).foregroundStyle(.ink3)
                        Text(ev.title).auraFont(14, .semibold).foregroundStyle(.ink)
                        Text(when(ev) + (ev.location.map { " · \($0)" } ?? "")).auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
                        HStack(spacing: 8) {
                            AsyncButton(title: "Google Calendar", symbol: "calendar.badge.plus", kind: .primary, size: .small, busy: busy == "google") { await add(ev, "google") }
                            AsyncButton(title: "Outlook", size: .small, busy: busy == "microsoft") { await add(ev, "microsoft") }
                            AsyncButton(title: "Download .ics", symbol: "arrow.down.doc", kind: .ghost, size: .small, busy: busy == "ics") { await ics(ev) }
                        }
                        .padding(.top, 4)
                    }
                    Spacer()
                    IconButton(symbol: "xmark", help: "Dismiss", size: 24) { dismissed = true }
                }
                .padding(12)
                .background(Color.glassStrong, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.hairline))
            }
        }
        .task(id: message.id) {
            guard model.settings.notifications.calendarSuggestions, !message.isOutgoing, message.isSpam != true else { return }
            event = try? await model.api.extractEvent(messageId: message.id)
        }
    }

    private func date(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: iso) { return d }
        f.formatOptions = [.withInternetDateTime]; if let d = f.date(from: iso) { return d }
        return DashboardWeek.iso.date(from: String(iso.prefix(10)))
    }
    private func month(_ iso: String) -> String { date(iso)?.formatted(.dateTime.month(.abbreviated)).uppercased() ?? "" }
    private func day(_ iso: String) -> String { date(iso)?.formatted(.dateTime.day()) ?? "" }
    private func when(_ ev: CalendarEventDraft) -> String {
        guard let s = date(ev.start) else { return ev.start }
        if ev.allDay { return s.formatted(date: .complete, time: .omitted) + " · All day" }
        let e = date(ev.end)
        return s.formatted(date: .abbreviated, time: .shortened) + (e.map { "–" + $0.formatted(date: .omitted, time: .shortened) } ?? "")
    }

    /// Creates the event directly when that calendar is connected; otherwise opens the provider's pre-filled page.
    private func add(_ ev: CalendarEventDraft, _ provider: String) async {
        busy = provider
        defer { busy = nil }
        let connected = provider == "google" ? model.integrations?.google.connected == true : model.integrations?.microsoft.connected == true
        do {
            let r = try await model.api.createEvent(provider: connected ? provider : "link", event: ev)
            if r.created {
                model.show("Added to \(provider == "google" ? "Google Calendar" : "Outlook")", action: r.htmlLink == nil ? nil : "Open") { if let l = r.htmlLink, let u = URL(string: l) { NSWorkspace.shared.open(u) } }
            } else if let u = URL(string: provider == "microsoft" && !connected ? outlookURL(ev) : r.templateUrl) {
                NSWorkspace.shared.open(u)
            }
        } catch { model.show(error.localizedDescription) }
    }

    private func outlookURL(_ ev: CalendarEventDraft) -> String {
        var c = URLComponents(string: "https://outlook.live.com/calendar/0/deeplink/compose")!
        c.queryItems = [.init(name: "subject", value: ev.title), .init(name: "startdt", value: ev.start), .init(name: "enddt", value: ev.end),
                        .init(name: "location", value: ev.location), .init(name: "body", value: ev.description), .init(name: "allday", value: ev.allDay ? "true" : "false")]
        return c.url?.absoluteString ?? ""
    }

    private func ics(_ ev: CalendarEventDraft) async {
        busy = "ics"
        defer { busy = nil }
        do {
            let data = try await model.api.icsFile(ev)
            let panel = NSSavePanel()
            panel.nameFieldStringValue = "\(ev.title.replacingOccurrences(of: "[^\\w\\s-]+", with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces).isEmpty ? "event" : ev.title.replacingOccurrences(of: "[^\\w\\s-]+", with: "", options: .regularExpression)).ics"
            panel.allowedContentTypes = [UTType(filenameExtension: "ics") ?? .data]
            guard panel.runModal() == .OK, let url = panel.url else { return }
            try Quarantine.write(data, to: url)
            model.show("Saved \(url.lastPathComponent)")
        } catch { model.show(error.localizedDescription) }
    }
}
