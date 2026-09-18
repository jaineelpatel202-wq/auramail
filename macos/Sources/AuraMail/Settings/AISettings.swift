import SwiftUI

struct AISettings: View {
    @Environment(AppModel.self) private var model
    @State private var status: AIStatus?
    @State private var statusError: String?
    @State private var checking = false
    @State private var apiKey = ""

    private let providerLabel = ["local": "Built-in", "ollama": "Ollama", "openai_compatible": "Local OpenAI-compatible server"]

    var body: some View {
        let ai = model.settings.ai
        let isAdmin = model.user?.isAdmin == true
        let urlHint: String? = isAdmin ? nil : "Set by your administrator"
        let models = status?.models ?? []
        SectionPage(section: .ai) {
            Callout(symbol: "checkmark.shield.fill", title: "Private by design", tone: .success) {
                Text("AuraMail never sends your email to a cloud AI. Everything runs on this server — with the built-in engine, or a model you host yourself with Ollama or LM Studio.")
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
        .task { apiKey = ai.compatibleApiKey; await load() }
    }

    private var statusLine: String {
        if checking && status == nil { return "Checking your AI engine…" }
        if let statusError { return statusError }
        guard let s = status else { return "" }
        return (s.model.isEmpty ? "No model selected" : "Model \(s.model)") + (s.note.map { " · \($0)" } ?? "")
    }

    private func load() async {
        checking = true
        defer { checking = false }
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
