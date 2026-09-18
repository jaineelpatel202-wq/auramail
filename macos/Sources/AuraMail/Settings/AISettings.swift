import SwiftUI

struct AISettings: View {
    @Environment(AppModel.self) private var model
    @State private var status: AIStatus?
    @State private var statusError: String?
    @State private var checking = false
    @State private var apiKey = ""
    @State private var aura: AuraMemory?
    @State private var gemmaBusy = false
    @State private var note = ""
    @State private var noteAccount = ""
    @State private var savingNote = false
    @State private var showLessons = false
    @State private var confirm: ConfirmRequest?

    private let providerLabel = ["local": "Built-in", "gemma": "Gemma (on this server)", "ollama": "Ollama", "openai_compatible": "Local OpenAI-compatible server"]

    var body: some View {
        let ai = model.settings.ai
        let isAdmin = model.user?.isAdmin == true
        let urlHint: String? = isAdmin ? nil : "Set by your administrator"
        let models = status?.models ?? []
        SectionPage(section: .ai) {
            Callout(symbol: "checkmark.shield.fill", title: "Private by design", tone: .success) {
                Text("AuraMail never sends your email to a cloud AI. Everything runs on this server — with the built-in engine, Google’s open Gemma model running right here, or a model you host yourself with Ollama or LM Studio.")
            }

            SettingsCard {
                SettingRow(title: providerLabel[status?.provider ?? ai.provider] ?? ai.provider, description: statusLine) {
                    HStack(spacing: 10) {
                        if checking && status == nil { EmptyView() }
                        else if statusError != nil { Pill(text: "Status unavailable", tone: .danger) }
                        else if let status { Pill(text: status.available ? "Ready" : "Not reachable", tone: status.available ? .success : .warning) }
                        if checking { ProgressView().controlSize(.small) } else {
                            IconButton(symbol: "arrow.clockwise", help: "Check again") { Task { await load() } }
                        }
                    }
                }
            }

            SettingsGroup(title: "Engine", description: "Pick where AI features run. You can switch at any time.") {
                VStack(spacing: 12) {
                    OptionCard(selected: ai.provider == "local", title: "Built-in", description: "Fast, lightweight on-server engine for suggestions, summaries and writing checks. No setup needed.",
                               badge: "Always available", symbol: "sparkles") { saveAI(["provider": "local"]) }

                    OptionCard(selected: ai.provider == "gemma", title: "Gemma — private, on this server",
                               description: "Google’s open Gemma model runs inside AuraMail itself — no API, no account, nothing sent to Google. Best for drafts in your voice.",
                               badge: status?.gemma?.models.first(where: { $0.id == ai.gemmaModel })?.installed == true ? "Downloaded" : "Needs download",
                               symbol: "diamond") {
                        saveAI(["provider": "gemma"])
                    } preview: {
                        if ai.provider == "gemma", let g = status?.gemma { gemmaPanel(g, ai: ai, isAdmin: isAdmin) }
                    }

                    OptionCard(selected: ai.provider == "ollama", title: "Ollama", description: "Run open models like Llama on this machine for higher-quality drafts.",
                               badge: status?.ollamaDetected == true ? "Detected" : "Not detected", symbol: "server.rack") {
                        saveAI(["provider": "ollama"])
                    } preview: {
                        if ai.provider == "ollama" {
                            VStack(alignment: .leading, spacing: 14) {
                                HStack(alignment: .top, spacing: 14) {
                                    FormField(label: "Server URL", hint: urlHint) {
                                        AutosaveField(value: ai.ollamaUrl, placeholder: "http://127.0.0.1:11434", mono: true, disabled: !isAdmin) { saveAI(["ollamaUrl": $0.trimmingCharacters(in: .whitespaces)]) }
                                    }
                                    FormField(label: "Model", hint: models.isEmpty ? "Type a model name, or pull one first" : "\(models.count) model\(models.count == 1 ? "" : "s") installed") {
                                        if !models.isEmpty && status?.provider != "openai_compatible" {
                                            MenuPicker(options: (models.contains(ai.ollamaModel) || ai.ollamaModel.isEmpty ? [] : [(ai.ollamaModel, "\(ai.ollamaModel) (not installed)")]) + models.map { ($0, $0) },
                                                       selection: ai.ollamaModel, width: nil) { saveAI(["ollamaModel": $0]) }
                                        } else {
                                            AutosaveField(value: ai.ollamaModel, placeholder: "llama3.2:3b", mono: true) { saveAI(["ollamaModel": $0.trimmingCharacters(in: .whitespaces)]) }
                                        }
                                    }
                                }
                                if status?.ollamaDetected != true {
                                    Text("Install Ollama from **ollama.com**, then download a small, capable model:").auraFont(12.5).foregroundStyle(.ink2)
                                    CopyField(value: "ollama pull llama3.2:3b")
                                }
                            }
                            .padding(16)
                            .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
                        }
                    }

                    OptionCard(selected: ai.provider == "openai_compatible", title: "Local OpenAI-compatible server",
                               description: "LM Studio, llama.cpp, vLLM or LocalAI running on your own hardware.", symbol: "cpu") {
                        saveAI(["provider": "openai_compatible"])
                    } preview: {
                        if ai.provider == "openai_compatible" {
                            VStack(alignment: .leading, spacing: 14) {
                                FormField(label: "Base URL", hint: urlHint ?? "Must point to a server you control.") {
                                    AutosaveField(value: ai.compatibleUrl, placeholder: "http://127.0.0.1:1234/v1", mono: true, disabled: !isAdmin) { saveAI(["compatibleUrl": $0.trimmingCharacters(in: .whitespaces)]) }
                                }
                                HStack(alignment: .top, spacing: 14) {
                                    FormField(label: "Model") {
                                        if !models.isEmpty && status?.provider == "openai_compatible" {
                                            MenuPicker(options: [("", "Choose a model…")] + models.map { ($0, $0) }, selection: ai.compatibleModel, width: nil) { saveAI(["compatibleModel": $0]) }
                                        } else {
                                            AutosaveField(value: ai.compatibleModel, placeholder: "e.g. qwen2.5-7b-instruct", mono: true) { saveAI(["compatibleModel": $0.trimmingCharacters(in: .whitespaces)]) }
                                        }
                                    }
                                    FormField(label: "API key", hint: "Optional — only if your server requires one.") {
                                        AuraField(placeholder: "sk-local-…", text: $apiKey, secure: true, onSubmit: saveKey, onBlur: saveKey)
                                    }
                                }
                            }
                            .padding(16)
                            .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
                        }
                    }
                }
            }

            SettingsGroup(title: "Writing") {
                SettingsCard {
                    SettingRow(title: "Default tone", description: "Used for AI drafts unless you pick another tone in the composer.") {
                        MenuPicker(options: [("professional", "Professional"), ("friendly", "Friendly"), ("concise", "Concise"), ("formal", "Formal")],
                                   selection: ai.tone, width: 170) { model.save(["ai": ["tone": $0]]) }
                    }
                    ToggleRow(title: "Learn from my sent mail", description: "Match your own phrasing and reuse replies you’ve written before.", icon: "text.book.closed", isOn: ai.learnFromSent) {
                        model.save(["ai": ["learnFromSent": $0]])
                    }
                    ToggleRow(title: "Smart reply suggestions", description: "Offer quick replies under messages you read.", icon: "lightbulb", isOn: ai.smartSuggestions) {
                        model.save(["ai": ["smartSuggestions": $0]])
                    }
                    ToggleRow(title: "Writing assistant", description: "Spelling, grammar and clarity hints while you compose.", icon: "pencil.line", isOn: ai.writingAssist) {
                        model.save(["ai": ["writingAssist": $0]])
                    }
                    ToggleRow(title: "Read attachments for context", description: "Let drafts and summaries use the text of PDFs, documents and spreadsheets.", icon: "paperclip", isOn: ai.includeAttachments) {
                        model.save(["ai": ["includeAttachments": $0]])
                    }
                }
            }

            auraSection(ai)

            SettingsGroup(title: "Performance") {
                SettingsCard {
                    ToggleRow(title: "Cache AI responses", description: "Reuse answers for identical requests — faster, and saves work on local models. Stored encrypted.",
                              icon: "checkmark.shield", isOn: ai.cacheResponses) { model.save(["ai": ["cacheResponses": $0]]) }
                    SettingRow(title: "Cached responses", description: status.map { "\($0.cacheEntries.formatted()) entr\($0.cacheEntries == 1 ? "y" : "ies") stored" } ?? "Counting…") {
                        AsyncButton(title: "Clear AI cache", symbol: "trash", size: .small) {
                            do {
                                let r = try await model.api.clearAICache()
                                model.notify("AI cache cleared — \(r.removed) cached response\(r.removed == 1 ? "" : "s") removed.")
                                await load()
                            } catch { model.notify("Couldn’t clear the AI cache", error) }
                        }
                        .disabled((status?.cacheEntries ?? 0) == 0)
                    }
                }
            }
        }
        .task { apiKey = ai.compatibleApiKey; await load(); await loadAura() }
        // Poll while a Gemma model is downloading; the loop ends (and the task restarts idle) once nothing is in flight.
        .task(id: status?.gemma?.downloading == true) {
            while status?.gemma?.downloading == true, !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(1500))
                if Task.isCancelled { break }
                await load(quiet: true)
            }
        }
        .confirmation($confirm)
    }

    /* ───────────── Gemma (inside the engine option card) ───────────── */

    @ViewBuilder private func gemmaPanel(_ g: GemmaStatus, ai: UserSettings.AI, isAdmin: Bool) -> some View {
        Group {
            if !g.runtimeInstalled.chat {
                Callout(symbol: "exclamationmark.triangle.fill", title: "Gemma runtime isn’t installed", tone: .warning) {
                    Text("The optional **node-llama-cpp** package failed to install on this server. Redeploy, or check the build log for install errors.")
                }
            } else {
                let chat = g.models.filter { $0.kind == "chat" }
                let embed = g.models.first { $0.kind == "embed" }
                let selected = chat.first { $0.id == ai.gemmaModel }
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 14) {
                        FormField(label: "Model", hint: "This server can use \(Self.mb(g.totalMemoryMB)) of memory.") {
                            Picker("", selection: Binding(get: { ai.gemmaModel }, set: { id in
                                if chat.first(where: { $0.id == id })?.fits != false { saveAI(["gemmaModel": id]) }
                            })) {
                                ForEach(chat) { m in
                                    Text("\(m.label) — \(Self.mb(m.sizeMB))\(m.fits ? "" : " (needs more memory)")").tag(m.id).disabled(!m.fits)
                                }
                            }
                            .labelsHidden().pickerStyle(.menu)
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Status").auraFont(12.5, .semibold).foregroundStyle(.ink)
                            Text((g.running ? "Loaded: \(g.loaded.isEmpty ? "starting" : g.loaded.joined(separator: ", "))" : "Not loaded — starts on first use, unloads after 10 idle minutes.")
                                 + (g.cooldownMinutes > 0 ? " Paused \(g.cooldownMinutes) min after a crash." : ""))
                                .auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
                            if let e = g.lastError, !e.isEmpty { Text(e).auraFont(12.5).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    VStack(spacing: 8) {
                        ForEach([selected, embed].compactMap { $0 }) { m in gemmaModelRow(m, isAdmin: isAdmin) }
                    }
                    if !isAdmin && !(selected?.installed == true && embed?.installed == true) {
                        Text("Ask your administrator to download the models.").auraFont(12.5).foregroundStyle(.ink2)
                    }
                }
            }
        }
        .padding(16)
        .overlay(alignment: .top) { Rectangle().fill(Color.hairline).frame(height: 1) }
    }

    private func gemmaModelRow(_ m: GemmaModelInfo, isAdmin: Bool) -> some View {
        let d = m.download
        let downloading = d?.active == true
        let pct = Int(((d?.fraction ?? 0) * 100).rounded())
        return HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(m.label).auraFont(13.5, .medium).foregroundStyle(.ink)
                    if m.installed { Pill(text: "Downloaded", tone: .success) }
                    else if downloading { Pill(text: d?.state == "verifying" ? "Verifying" : "\(pct)%", tone: .info) }
                    else { Pill(text: "Not downloaded", tone: .neutral) }
                }
                Text("\(m.kind == "chat" ? "Writes drafts, summaries and answers" : "Understands meaning — finds your similar past emails") · \(Self.mb(m.sizeMB)) download · ~\(Self.mb(m.ramMB)) memory")
                    .auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
                if downloading {
                    ProgressView(value: d?.fraction ?? 0).progressViewStyle(.linear).frame(maxWidth: 240).padding(.top, 4)
                        .accessibilityLabel("\(m.label) download")
                }
                if d?.state == "error", let e = d?.error { Text(e).auraFont(12.5).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 8)
            if isAdmin {
                if m.installed {
                    Button {
                        confirm = ConfirmRequest(title: "Delete \(m.label)?", message: "The model files are removed from this server. You can download them again later.",
                                                 confirmLabel: "Delete", destructive: true) { Task { await gemmaAction { try await model.api.deleteGemmaModel(m.id) } } }
                    } label: { Label("Delete", systemImage: "trash") }
                        .auraButton(.ghost, .small).disabled(gemmaBusy)
                } else {
                    Button { Task { await gemmaAction { try await model.api.downloadGemmaModel(m.id) } } } label: {
                        Label(d?.state == "error" ? "Retry" : "Download", systemImage: "arrow.down.circle")
                    }
                    .auraButton(.primary, .small).disabled(gemmaBusy || downloading || !m.fits)
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Color.wash, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.hairline))
    }

    private func gemmaAction(_ op: () async throws -> GemmaStatus) async {
        gemmaBusy = true
        defer { gemmaBusy = false }
        do {
            let g = try await op()
            status?.gemma = g
        } catch { model.notify("Couldn’t update the Gemma model", error) }
        await load(quiet: true)
    }

    private static func mb(_ n: Int) -> String { n >= 1024 ? String(format: "%.1f GB", Double(n) / 1024) : "\(n) MB" }

    /* ───────────── AuraAI memory ───────────── */

    @ViewBuilder private func auraSection(_ ai: UserSettings.AI) -> some View {
        let embedReady = status?.gemma?.models.first(where: { $0.kind == "embed" })?.installed == true
        let stats = aura?.stats ?? status?.aura
        SettingsGroup(title: "AuraAI", description: "Your private assistant’s memory. It learns from mail you’ve sent and from the AI drafts you edit and send, and keeps everything encrypted on this server.") {
            SettingsCard {
                ToggleRow(title: "Match past emails by meaning",
                          description: embedReady
                            ? "Uses EmbeddingGemma to find your replies to similar emails, even when the wording differs." + (stats.map { " \($0.embeddedReplies) of \($0.replies) past replies understood." } ?? "")
                            : "Download EmbeddingGemma under the Gemma engine above to turn this on. Until then AuraAI matches by keywords.",
                          icon: "magnifyingglass", isOn: ai.semanticMemory) { model.save(["ai": ["semanticMemory": $0]]) }
                ToggleRow(title: "Use AuraAI memory", description: "Bring your notes and how you usually write to each sender into drafts, suggestions and Ask AI.",
                          icon: "brain", isOn: ai.auraMemory) { model.save(["ai": ["auraMemory": $0]]) }
                ToggleRow(title: "Learn from AI drafts I send",
                          description: "When you send a Gemma draft (edited or not), AuraAI keeps what you sent and reuses it for similar mail — even when no model is loaded.",
                          icon: "graduationcap", isOn: ai.auraLessons) { model.save(["ai": ["auraLessons": $0]]) }
            }
            SettingsCard {
                SettingRow(title: "Things AuraAI should remember",
                           description: "Facts it can use when writing for you — e.g. your office address, working hours, or how to sign work mail.",
                           icon: "note.text", stacked: true) {
                    notesEditor
                }
                SettingRow(title: "Lessons learned",
                           description: (stats?.lessons ?? 0) > 0
                            ? "\(stats!.lessons) AI draft\(stats!.lessons == 1 ? "" : "s") you sent. AuraAI reuses them for similar emails."
                            : "None yet — send a Gemma draft and AuraAI learns from what you sent.",
                           icon: "graduationcap", stacked: showLessons && !(aura?.lessons.isEmpty ?? true)) {
                    lessonsControl(count: stats?.lessons ?? 0)
                }
            }
        }
    }

    private var notesEditor: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                AuraField(placeholder: "I’m out of office on Fridays", text: $note, onSubmit: { Task { await addNote() } })
                    .onChange(of: note) { _, v in if v.count > 500 { note = String(v.prefix(500)) } }
                if model.accounts.count > 1 {
                    MenuPicker(options: [("", "All accounts")] + model.accounts.map { ($0.id, $0.email) }, selection: noteAccount, width: 190) { noteAccount = $0 }
                        .accessibilityLabel("Applies to")
                }
                AsyncButton(title: "Remember", symbol: "plus", kind: .primary, busy: savingNote) { await addNote() }
                    .disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if let notes = aura?.notes, !notes.isEmpty {
                VStack(spacing: 6) {
                    ForEach(notes) { n in
                        memoryItem(delete: "Forget this note", onDelete: { await removeAura { try await model.api.deleteAuraNote(n.id) } }) {
                            Text(n.text).auraFont(13).foregroundStyle(.ink).fixedSize(horizontal: false, vertical: true)
                            Text(accountName(n.accountId)).auraFont(11.5).foregroundStyle(.ink2)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private func lessonsControl(count: Int) -> some View {
        if count > 0 {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Button(showLessons ? "Hide" : "Show") { showLessons.toggle() }.auraButton(.ghost, .small)
                    Button {
                        confirm = ConfirmRequest(title: "Forget all lessons?", message: "AuraAI stops reusing the AI drafts you’ve sent. Your notes are kept.",
                                                 confirmLabel: "Forget all", destructive: true) {
                            Task {
                                do { try await model.api.forgetAura("lessons"); model.notify("AuraAI forgot its lessons") }
                                catch { model.notify("Couldn’t clear lessons", error) }
                                await loadAura(); await load(quiet: true)
                            }
                        }
                    } label: { Label("Forget all", systemImage: "trash") }
                        .auraButton(.secondary, .small)
                }
                if showLessons, let lessons = aura?.lessons, !lessons.isEmpty {
                    VStack(spacing: 6) {
                        ForEach(lessons) { l in
                            memoryItem(delete: "Forget this lesson", onDelete: { await removeAura { try await model.api.deleteAuraLesson(l.id) } }) {
                                (Text(l.subject.isEmpty ? "(no subject)" : l.subject).foregroundColor(.ink)
                                 + Text(l.from.isEmpty ? "" : " — \(l.from)").fontWeight(.regular).foregroundColor(.ink2))
                                    .auraFont(13, .medium).lineLimit(1)
                                Text(l.text).auraFont(12.5).foregroundStyle(.ink2).lineLimit(2)
                                Text("\(accountName(l.accountId)) · taught by \(l.model.replacingOccurrences(of: "gemma:", with: ""))").auraFont(11.5).foregroundStyle(.ink2)
                            }
                        }
                    }
                }
            }
        }
    }

    private func memoryItem<C: View>(delete help: String, onDelete: @escaping () async -> Void, @ViewBuilder content: () -> C) -> some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) { content() }.frame(maxWidth: .infinity, alignment: .leading)
            IconButton(symbol: "trash", help: help) { Task { await onDelete() } }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Color.wash, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func accountName(_ id: String?) -> String {
        guard let id else { return "All accounts" }
        return model.accounts.first { $0.id == id }?.email ?? "One account"
    }

    private func addNote() async {
        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !savingNote else { return }
        savingNote = true
        defer { savingNote = false }
        do {
            _ = try await model.api.addAuraNote(text: String(text.prefix(500)), accountId: noteAccount.isEmpty ? nil : noteAccount)
            note = ""
            await loadAura()
        } catch { model.notify("Couldn’t save the note", error) }
    }

    private func removeAura(_ op: () async throws -> Void) async {
        do { try await op() } catch { model.notify("Couldn’t delete it", error) }
        await loadAura()
        await load(quiet: true)
    }

    private func loadAura() async {
        // Older servers don't have AuraAI; the section then just shows no notes.
        if let a = try? await model.api.auraMemory() { aura = a }
    }

    private var statusLine: String {
        if checking && status == nil { return "Checking your AI engine…" }
        if let statusError { return statusError }
        guard let s = status else { return "" }
        return (s.model.isEmpty ? "No model selected" : "Model \(s.model)") + (s.note.map { " · \($0)" } ?? "")
    }

    private func load(quiet: Bool = false) async {
        if !quiet { checking = true }
        defer { if !quiet { checking = false } }
        do { status = try await model.api.aiStatus(); statusError = nil } catch { statusError = error.localizedDescription }
    }

    private func saveAI(_ patch: [String: Any]) {
        model.save(["ai": patch])
        Task { try? await Task.sleep(for: .milliseconds(700)); await load() }
    }

    private func saveKey() {
        if apiKey != model.settings.ai.compatibleApiKey { saveAI(["compatibleApiKey": apiKey]) }
    }
}
