import SwiftUI

/// Create / edit a filter: conditions (all/any), actions, test on recent mail (web FilterBuilder).
struct FilterBuilder: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.aura) private var t
    let seed: FilterSeed
    let onSaved: () async -> Void

    struct Draft: Equatable {
        var name = ""
        var accountId: String?
        var matchType = "all"
        var conditions: [FilterCondition] = [FilterCondition(field: "from", operator: "contains", value: "")]
        var actions: [FilterAction] = [FilterAction(type: "move", folderId: "")]
        var stopProcessing = false
        var enabled = true
    }

    @State private var draft = Draft()
    @State private var initial = Draft()
    @State private var saving = false
    @State private var error: String?
    @State private var testing = false
    @State private var test: FilterTestResult?
    @State private var testError: String?
    @State private var confirm: ConfirmRequest?
    @State private var passwordPrompt: PasswordPrompt?

    private var existing: MailFilter? { seed.filter }

    var body: some View {
        SheetScaffold(title: existing == nil ? "New filter" : "Edit filter", subtitle: "Filters run on new mail as it syncs, in priority order.", width: 760, height: 700) {
            VStack(alignment: .leading, spacing: 24) {
                HStack(alignment: .top, spacing: 14) {
                    FormField(label: "Name", hint: draft.name.trimmingCharacters(in: .whitespaces).isEmpty ? "Leave blank to use “\(FilterText.autoName(draft.conditions))”" : nil) {
                        AuraField(placeholder: "e.g. Acme invoices", text: $draft.name)
                    }
                    FormField(label: "Applies to") {
                        MenuPicker(options: [("", "All accounts")] + model.accounts.map { ($0.id, $0.label) }, selection: draft.accountId ?? "", width: nil) { changeScope($0.isEmpty ? nil : $0) }
                    }
                    .frame(width: 280)
                }

                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        Text("If a message matches").auraFont(13.5, .semibold)
                        Segmented(options: [.init(value: "all", label: "all"), .init(value: "any", label: "any")], selection: draft.matchType, small: true) {
                            draft.matchType = $0; test = nil
                        }
                        Text("of these conditions").auraFont(13.5, .semibold)
                    }
                    ForEach(draft.conditions.indices, id: \.self) { i in conditionRow(i) }
                    Button { draft.conditions.append(FilterCondition(field: "subject", operator: "contains", value: "")); test = nil } label: {
                        Label("Add condition", systemImage: "plus")
                    }
                    .auraButton(.ghost, .small)
                    .disabled(draft.conditions.count >= 25)
                }

                VStack(alignment: .leading, spacing: 10) {
                    Text("Then").auraFont(13.5, .semibold)
                    ForEach(draft.actions.indices, id: \.self) { i in actionRow(i) }
                    if draft.actions.contains(where: { $0.type == "forward" }) {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "arrowshape.turn.up.right.circle.fill").foregroundStyle(.warning)
                    Text("Forwarding only applies to new mail as it arrives (never to existing mail or “Run now”), is sent immediately with no undo, and every divert is logged. Adding a new address asks for your password.")
                }
                .auraFont(12).foregroundStyle(.ink2)
            }
            if draft.accountId == nil && draft.actions.contains(where: { $0.type == "move" }) && model.accounts.count > 1 {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "info.circle").foregroundStyle(.info)
                            Text("Folders belong to one account, so a move only applies to matching messages from that folder’s account. Add another “Move to folder” action to cover other accounts.")
                        }
                        .auraFont(12).foregroundStyle(.ink2)
                    }
                    HStack {
                        Button { addAction() } label: { Label("Add action", systemImage: "plus") }.auraButton(.ghost, .small).disabled(!canAddAction)
                        Spacer()
                        Toggle("Stop processing more rules after this one", isOn: $draft.stopProcessing).toggleStyle(.checkbox).auraFont(12.5)
                    }
                }

                VStack(alignment: .leading, spacing: 12) {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Summary · \(draft.accountId.flatMap { model.account($0)?.email } ?? "all accounts")").auraFont(12, .semibold).foregroundStyle(.ink3)
                            Text(FilterText.sentence(matchType: draft.matchType, conditions: draft.conditions, actions: draft.actions, stop: draft.stopProcessing,
                                                     accountId: draft.accountId, folders: model.folders, accounts: model.accounts))
                                .auraFont(13).fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        AsyncButton(title: "Test on recent mail", symbol: "flask", size: .small, busy: testing) { await runTest() }
                    }
                    if let testError { Text(testError).auraFont(12.5, .medium).foregroundStyle(.danger) }
                    if let test {
                        Rectangle().fill(Color.hairline).frame(height: 1)
                        (Text("Would match ") + Text(test.matched.formatted()).bold() + Text(" of the last 500 messages.")).auraFont(13).foregroundStyle(.ink)
                        if !test.sample.isEmpty {
                            VStack(spacing: 0) {
                                ForEach(Array(test.sample.prefix(8).enumerated()), id: \.element.id) { i, m in
                                    if i > 0 { Rectangle().fill(Color.hairline).frame(height: 1) }
                                    HStack(spacing: 10) {
                                        Circle().fill(model.account(m.accountId).map { Color(hex: $0.color) } ?? Color.washActive).frame(width: 7, height: 7)
                                        Text(m.from.display).auraFont(12.5, .medium).foregroundStyle(.ink).lineLimit(1).frame(width: 150, alignment: .leading)
                                        Text(m.subject.isEmpty ? "(no subject)" : m.subject).auraFont(12.5).foregroundStyle(.ink2).lineLimit(1)
                                        Spacer(minLength: 4)
                                        if m.hasAttachments { Image(systemName: "paperclip").auraFont(11).foregroundStyle(.ink3) }
                                        Text(shortDate(m.date)).auraFont(11.5).monospacedDigit().foregroundStyle(.ink3)
                                    }
                                    .padding(.horizontal, 12).padding(.vertical, 8)
                                }
                            }
                            .background(Color.glassStrong, in: RoundedRectangle(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.hairline))
                        }
                    }
                }
                .padding(16).card(16)
            }
            .padding(.top, 4)
        } footer: {
            Toggle("Enabled", isOn: $draft.enabled).toggleStyle(.checkbox).auraFont(13)
            Spacer()
            if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger).lineLimit(2) }
            Button("Cancel") { requestClose() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
            AsyncButton(title: existing == nil ? "Create filter" : "Save filter", kind: .primary, busy: saving) { await save() }
        }
        .confirmation($confirm)
        .sheet(item: $passwordPrompt) { PasswordPromptSheet(prompt: $0) }
        .onAppear(perform: setup)
    }

    /* ───────── Rows ───────── */

    private func conditionRow(_ i: Int) -> some View {
        let c = draft.conditions[i]
        let bool = FilterText.isBool(c.field)
        var regexError: String?
        if c.operator == "matches_regex", !c.value.isEmpty, (try? NSRegularExpression(pattern: c.value)) == nil { regexError = "Invalid pattern" }
        return HStack(alignment: .top, spacing: 8) {
            Text(i == 0 ? "if" : draft.matchType == "all" ? "and" : "or").auraFont(12, .semibold).foregroundStyle(.ink3).frame(width: 30, height: 30)
            MenuPicker(options: FilterText.fields.map { ($0.0, $0.1) }, selection: c.field, width: 150) { f in
                let nb = FilterText.isBool(f)
                draft.conditions[i] = FilterCondition(field: f, operator: nb ? "is_true" : bool ? "contains" : c.operator, value: nb ? "" : c.value)
                test = nil
            }
            MenuPicker(options: bool ? FilterText.boolOperators : FilterText.textOperators, selection: c.operator, width: bool ? 90 : 190) {
                draft.conditions[i].operator = $0; test = nil
            }
            if bool {
                Text(c.operator == "is_false" ? "Messages without attachments" : "Messages with at least one attachment")
                    .auraFont(12.5).foregroundStyle(.ink2).frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
            } else {
                VStack(alignment: .leading, spacing: 3) {
                    AuraField(placeholder: c.operator == "matches_regex" ? "^invoice-\\d+" : FilterText.fields.first { $0.0 == c.field }?.2 ?? "",
                              text: Binding(get: { draft.conditions[safe: i]?.value ?? "" }, set: { if draft.conditions.indices.contains(i) { draft.conditions[i].value = $0; test = nil } }),
                              mono: c.operator == "matches_regex", invalid: regexError != nil)
                    if let regexError { Text(regexError).auraFont(11.5, .medium).foregroundStyle(.danger) }
                }
            }
            if draft.conditions.count > 1 {
                IconButton(symbol: "xmark", help: "Remove condition", size: 30) { draft.conditions.remove(at: i); test = nil }
            } else {
                Color.clear.frame(width: 30, height: 30)
            }
        }
        .padding(8)
        .card(12)
    }

    private func actionRow(_ i: Int) -> some View {
        let a = draft.actions[i]
        let meta = FilterText.actions.first { $0.0 == a.type } ?? FilterText.actions[0]
        let used = Set(draft.actions.map(\.type))
        let options = FilterText.actions.filter { $0.0 == a.type || !used.contains($0.0) || FilterText.repeatable($0.0, accountScoped: draft.accountId != nil) }
        return HStack(spacing: 8) {
            Image(systemName: meta.2).auraFont(14, .semibold).foregroundStyle(t.accentText)
                .frame(width: 30, height: 30).background(t.accentSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            MenuPicker(options: options.map { ($0.0, $0.1) }, selection: a.type, width: 180) { type in
                draft.actions[i] = .blank(type)
            }
            Group {
                switch a.type {
                case "move":
                    FolderMenu(accountId: draft.accountId, selection: a.folderId ?? "") { draft.actions[i].folderId = $0 }
                case "categorize":
                    MenuPicker(options: FilterText.categories, selection: a.category ?? "work", width: nil) { draft.actions[i].category = $0 }
                case "mark_spam":
                    Text("Moves to Junk and trains the spam classifier").auraFont(12.5).foregroundStyle(.ink2)
                case "no_notify":
                    Text("Deliver silently — no push or in-app alert").auraFont(12.5).foregroundStyle(.ink2)
                case "forward":
                    AuraField(placeholder: "someone@example.com", text: Binding(get: { draft.actions[safe: i]?.to ?? "" }, set: { if draft.actions.indices.contains(i) { draft.actions[i].to = $0 } }),
                              invalid: !(a.to ?? "").isEmpty && !isValidEmail(a.to ?? ""))
                        .help("New matching mail is forwarded immediately from the account it arrived in")
                default:
                    EmptyView()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if draft.actions.count > 1 {
                IconButton(symbol: "xmark", help: "Remove action", size: 30) { draft.actions.remove(at: i) }
            } else {
                Color.clear.frame(width: 30, height: 30)
            }
        }
        .padding(8)
        .card(12)
    }

    /* ───────── Logic ───────── */

    private var canAddAction: Bool {
        let used = Set(draft.actions.map(\.type))
        return draft.actions.count < 10 && FilterText.actions.contains { !used.contains($0.0) || FilterText.repeatable($0.0, accountScoped: draft.accountId != nil) }
    }

    private func addAction() {
        let used = Set(draft.actions.map(\.type))
        let type = FilterText.actions.first { !used.contains($0.0) }?.0 ?? "forward"
        draft.actions.append(.blank(type))
    }

    private func setup() {
        if let f = existing {
            draft = Draft(name: f.name, accountId: f.accountId, matchType: f.matchType, conditions: f.conditions, actions: f.actions, stopProcessing: f.stopProcessing, enabled: f.enabled)
        }
        initial = draft
    }

    private func changeScope(_ accountId: String?) {
        draft.accountId = accountId
        // A folder from another account can't be a target any more.
        for i in draft.actions.indices where draft.actions[i].type == "move" {
            if let id = accountId, model.folder(draft.actions[i].folderId)?.accountId != id { draft.actions[i].folderId = "" }
        }
        test = nil
    }

    private var problem: String? {
        if draft.conditions.isEmpty { return "Add at least one condition" }
        for c in draft.conditions where !FilterText.isBool(c.field) {
            if c.value.trimmingCharacters(in: .whitespaces).isEmpty { return "Fill in every condition value" }
            if c.operator == "matches_regex", (try? NSRegularExpression(pattern: c.value)) == nil { return "“\(c.value)” isn’t a valid pattern" }
        }
        if draft.actions.isEmpty { return "Add at least one action" }
        if draft.actions.contains(where: { $0.type == "move" && ($0.folderId ?? "").isEmpty }) { return "Choose a folder to move messages to" }
        if draft.actions.contains(where: { $0.type == "forward" && !isValidEmail($0.to ?? "") }) { return "Enter a valid address to forward to" }
        if draft.actions.filter({ $0.type == "forward" }).count > 5 { return "A filter can forward to at most 5 addresses" }
        return nil
    }

    private func runTest() async {
        if draft.conditions.contains(where: { !FilterText.isBool($0.field) && $0.value.trimmingCharacters(in: .whitespaces).isEmpty }) {
            testError = "Fill in every condition value first"; return
        }
        testing = true; testError = nil
        defer { testing = false }
        var body: [String: Any] = ["matchType": draft.matchType, "conditions": draft.conditions.map(\.json)]
        if let a = draft.accountId { body["accountId"] = a }
        do { test = try await model.api.testFilter(body) } catch { testError = error.localizedDescription }
    }

    private func save(password: String? = nil) async {
        if let problem { error = problem; return }
        saving = true; error = nil
        defer { saving = false }
        let conditions = draft.conditions.map { c -> [String: Any] in
            var c = c
            c.value = FilterText.isBool(c.field) ? "" : c.value.trimmingCharacters(in: .whitespaces)
            return c.json
        }
        var body: [String: Any] = [
            "name": draft.name.trimmingCharacters(in: .whitespaces).isEmpty ? FilterText.autoName(draft.conditions) : draft.name.trimmingCharacters(in: .whitespaces),
            "accountId": draft.accountId.map { $0 as Any } ?? NSNull(),
            "matchType": draft.matchType,
            "conditions": conditions,
            "actions": draft.actions.map(\.json),
            "stopProcessing": draft.stopProcessing,
            "enabled": draft.enabled,
        ]
        if let password { body["currentPassword"] = password }
        do {
            let saved: MailFilter
            if let existing { saved = try await model.api.updateFilter(existing.id, body) } else { saved = try await model.api.createFilter(body) }
            await onSaved()
            model.notify(existing == nil ? "Filter “\(saved.name)” created — it runs automatically on new mail." : "Filter saved")
            dismiss()
        } catch let e as APIError where e.passwordRequired && password == nil {
            // New forward targets need the account password (server rule); ask, then retry.
            passwordPrompt = PasswordPrompt(title: "Confirm forwarding", message: "Mail matching this filter will be forwarded automatically. Enter your AuraMail password to allow the new address.") { pw in
                await save(password: pw)
                return error
            }
        } catch { self.error = error.localizedDescription }
    }

    private func requestClose() {
        guard draft != initial, !saving else { dismiss(); return }
        confirm = ConfirmRequest(title: "Discard this filter?", message: "Your changes haven’t been saved.", confirmLabel: "Discard", destructive: true) { dismiss() }
    }
}

/// Destination folder picker grouped by account (web FolderSelect).
struct FolderMenu: View {
    @Environment(AppModel.self) private var model
    let accountId: String?
    let selection: String
    let onSelect: (String) -> Void

    var body: some View {
        let accounts = accountId.map { id in model.accounts.filter { $0.id == id } } ?? model.accounts
        Picker("", selection: Binding(get: { selection }, set: onSelect)) {
            Text("Choose a folder…").tag("")
            ForEach(accounts) { a in
                let items = flattenTree(buildFolderTree(model.folders.filter { $0.accountId == a.id }))
                Section(accountId == nil ? a.label : "") {
                    ForEach(items, id: \.0.id) { f, depth in
                        Text(String(repeating: "    ", count: depth) + f.name).tag(f.id).selectionDisabled(!f.selectable)
                    }
                }
            }
        }
        .labelsHidden()
        .pickerStyle(.menu)
    }
}

extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
