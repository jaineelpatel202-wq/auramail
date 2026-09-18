import SwiftUI

/* ───────── Vocabulary (web filterText.tsx) ───────── */

enum FilterText {
    static let fields: [(String, String, String)] = [
        ("from", "Sender", "name@company.com or a name"),
        ("sender_domain", "Sender domain", "acme-corp.com"),
        ("to", "To", "team@company.com"),
        ("cc", "Cc", "manager@company.com"),
        ("any_recipient", "Any recipient", "list@company.com"),
        ("subject", "Subject", "Invoice"),
        ("body", "Body", "unsubscribe"),
        ("has_attachment", "Has attachment", ""),
    ]
    static let textOperators: [(String, String)] = [
        ("contains", "contains"), ("not_contains", "doesn’t contain"), ("equals", "is exactly"),
        ("starts_with", "starts with"), ("ends_with", "ends with"), ("matches_regex", "matches pattern (regex)"),
    ]
    static let boolOperators: [(String, String)] = [("is_true", "yes"), ("is_false", "no")]
    static let operatorLabel = ["contains": "contains", "not_contains": "doesn’t contain", "equals": "is", "starts_with": "starts with",
                                "ends_with": "ends with", "matches_regex": "matches", "is_true": "yes", "is_false": "no"]
    /// Actions a filter can take. Kept as data so new action types (e.g. forwarding) slot in with one entry + one editor case.
    static let actions: [(String, String, String)] = [
        ("move", "Move to folder", "folder"),
        ("mark_read", "Mark as read", "envelope.open"),
        ("flag", "Flag", "flag"),
        ("categorize", "Set category", "tag"),
        ("mark_spam", "Mark as spam", "exclamationmark.shield"),
        ("trash", "Move to Trash", "trash"),
        ("no_notify", "Don’t notify me", "bell.slash"),
        ("forward", "Forward to address", "arrowshape.turn.up.right"),
    ]
    /// Action types that may appear more than once in a filter.
    static func repeatable(_ type: String, accountScoped: Bool) -> Bool { type == "forward" || (type == "move" && !accountScoped) }
    static let categories: [(String, String)] = [
        ("primary", "Primary"), ("work", "Work"), ("finance", "Finance"), ("social", "Social"), ("promotions", "Promotions"),
        ("updates", "Updates"), ("travel", "Travel"), ("personal", "Personal"), ("forums", "Forums"),
    ]

    static func fieldLabel(_ f: String) -> String { fields.first { $0.0 == f }?.1 ?? f }
    static func isBool(_ f: String) -> Bool { f == "has_attachment" }

    static func autoName(_ conditions: [FilterCondition]) -> String {
        guard let c = conditions.first else { return "New filter" }
        let base = isBool(c.field) ? (c.operator == "is_false" ? "No attachment" : "Has attachment") : "\(fieldLabel(c.field)) \(operatorLabel[c.operator] ?? c.operator) \(c.value)"
        let more = conditions.count > 1 ? " +\(conditions.count - 1)" : ""
        return (base.count > 56 ? String(base.prefix(55)) + "…" : base) + more
    }

    /// “If sender contains acme-corp.com → Move to Clients / Acme · Mark as read”
    static func sentence(matchType: String, conditions: [FilterCondition], actions: [FilterAction], stop: Bool, accountId: String?, folders: [Folder], accounts: [Account]) -> AttributedString {
        func plain(_ s: String) -> AttributedString { var a = AttributedString(s); a.swiftUI.foregroundColor = Color.ink2; return a }
        func strong(_ s: String) -> AttributedString { var a = AttributedString(s); a.swiftUI.foregroundColor = Color.ink; a.inlinePresentationIntent = .stronglyEmphasized; return a }
        func faint(_ s: String) -> AttributedString { var a = AttributedString(s); a.swiftUI.foregroundColor = Color.ink3; return a }
        var out = plain("If ")
        for (i, c) in conditions.enumerated() {
            if i > 0 { out += plain(matchType == "all" ? " and " : " or ") }
            if isBool(c.field) { out += strong(c.operator == "is_false" ? "has no attachment" : "has an attachment") }
            else { out += plain("\(fieldLabel(c.field).lowercased()) \(operatorLabel[c.operator] ?? c.operator) ") + strong(c.value.isEmpty ? "…" : c.value) }
        }
        out += faint("  →  ")
        for (i, a) in actions.enumerated() {
            if i > 0 { out += faint(" · ") }
            switch a.type {
            case "move":
                if let f = folders.first(where: { $0.id == a.folderId }) {
                    out += plain("Move to ") + strong(f.path.replacingOccurrences(of: f.delimiter ?? "/", with: " / "))
                    if accountId == nil, let acct = accounts.first(where: { $0.id == f.accountId }), accounts.count > 1 { out += faint(" (\(acct.email))") }
                } else {
                    var m = AttributedString("a missing folder"); m.swiftUI.foregroundColor = Color.danger
                    out += plain("Move to ") + m
                }
            case "categorize": out += plain("Categorize as ") + strong(categories.first { $0.0 == a.category }?.1 ?? (a.category ?? ""))
            case "forward": out += plain("Forward to ") + strong((a.to ?? "").isEmpty ? "…" : a.to!)
            default: out += plain(actions_label(a.type))
            }
        }
        if stop { out += faint(" · then stop") }
        return out
    }

    static func actions_label(_ type: String) -> String { actions.first { $0.0 == type }?.1 ?? type }
}

/* ───────── Section ───────── */

struct FiltersSettings: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var filters: [MailFilter]?
    @State private var loadError: String?
    @State private var editing: FilterSeed?
    @State private var divertLog: DivertSeed?
    struct DivertSeed: Identifiable { let id = UUID(); let filter: MailFilter? }

    var body: some View {
        SectionPage(section: .filters) {
            HStack(spacing: 8) {
                Button { divertLog = DivertSeed(filter: nil) } label: { Label("Divert log", systemImage: "arrowshape.turn.up.right") }.auraButton(.secondary)
                if filters?.isEmpty == false {
                    Button { editing = FilterSeed(filter: nil) } label: { Label("New filter", systemImage: "plus") }.auraButton(.primary)
                }
            }
        } content: {
            Callout(symbol: "bolt.fill", title: "Runs automatically during sync", tone: .accent) {
                Text("Every new message is checked against your enabled filters from top to bottom as it arrives. Use the arrows to change priority. To sort mail you already have, use **Run now**.")
            }
            if let loadError {
                SettingsCard { ErrorState(title: "Couldn’t load filters", message: loadError) { Task { await load() } } }
            } else if let filters {
                if filters.isEmpty {
                    SettingsCard {
                        EmptyState(symbol: "line.3.horizontal.decrease.circle", title: "No filters yet",
                                   message: "For example: if the sender is billing@acme-corp.com, move it to Clients / Acme and mark it as read.") {
                            Button { editing = FilterSeed(filter: nil) } label: { Label("Create your first filter", systemImage: "plus") }.auraButton(.primary)
                        }
                    }
                } else {
                    SettingsCard {
                        ForEach(Array(filters.enumerated()), id: \.element.id) { i, f in
                            FilterRow(filter: f, index: i, count: filters.count,
                                      onEdit: { editing = FilterSeed(filter: f) },
                                      onDivertLog: { divertLog = DivertSeed(filter: f) },
                                      onMove: { move(f.id, $0) },
                                      onChanged: { await load() })
                        }
                    }
                }
            } else {
                LoadingRows()
            }
        }
        .sheet(item: $editing) { seed in FilterBuilder(seed: seed) { await load() } }
        .sheet(item: $divertLog) { DivertLogSheet(filter: $0.filter) }
        .debugHook(model) { a in if a == "divert-log" { divertLog = DivertSeed(filter: nil) } else if a == "dismiss" { divertLog = nil } }
        .debugHook(model) { a in if a == "new-filter" { editing = FilterSeed(filter: nil) } else if a == "dismiss" { editing = nil } }
        .task { await load() }
    }

    private func load() async {
        do { filters = try await model.api.filters(); loadError = nil } catch { loadError = error.localizedDescription }
    }

    private func move(_ id: String, _ dir: Int) {
        guard var list = filters, let i = list.firstIndex(where: { $0.id == id }), list.indices.contains(i + dir) else { return }
        list.swapAt(i, i + dir)
        withAnimation(t.spring) { filters = list }
        Task {
            do { filters = try await model.api.reorderFilters(list.map(\.id)); model.saveState = .saved }
            catch { model.notify("Couldn’t reorder filters", error); await load() }
        }
    }
}

struct FilterSeed: Identifiable {
    let id = UUID()
    let filter: MailFilter?
}

private struct FilterRow: View {
    @Environment(AppModel.self) private var model
    let filter: MailFilter
    let index: Int
    let count: Int
    let onEdit: () -> Void
    var onDivertLog: () -> Void = {}
    let onMove: (Int) -> Void
    let onChanged: () async -> Void
    @State private var hover = false
    @State private var running = false
    @State private var enabled = true
    @State private var confirm: ConfirmRequest?
    @State private var passwordPrompt: PasswordPrompt?

    var body: some View {
        let account = filter.accountId.flatMap { model.account($0) }
        HStack(alignment: .top, spacing: 12) {
            Text("\(index + 1)").auraFont(11, .semibold).monospacedDigit().foregroundStyle(.ink2)
                .frame(width: 22, height: 22).background(Color.washActive, in: RoundedRectangle(cornerRadius: 6)).padding(.top, 1)
            VStack(alignment: .leading, spacing: 5) {
                Button(action: onEdit) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(filter.name).auraFont(14, .semibold).foregroundStyle(enabled ? Color.ink : Color.ink2)
                        Text(FilterText.sentence(matchType: filter.matchType, conditions: filter.conditions, actions: filter.actions, stop: filter.stopProcessing,
                                                 accountId: filter.accountId, folders: model.folders, accounts: model.accounts))
                            .auraFont(12.5).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                HStack(spacing: 6) {
                    if let account { Circle().fill(Color(hex: account.color)).frame(width: 7, height: 7) }
                    Text(account?.email ?? "All accounts")
                    Text("·")
                    Text((filter.matchCount ?? 0) > 0 ? "Matched \(filter.matchCount!.formatted()) time\(filter.matchCount == 1 ? "" : "s")" + (filter.lastMatchedAt.map { " · last \(timeAgo($0))" } ?? "") : "No matches yet")
                    if !enabled { Text("·"); Text("Paused").fontWeight(.semibold).foregroundStyle(.ink2) }
                }
                .auraFont(12).foregroundStyle(.ink3)
            }
            Spacer(minLength: 8)
            HStack(spacing: 0) {
                if hover {
                    IconButton(symbol: "arrow.up", help: "Move up", size: 26) { onMove(-1) }.disabled(index == 0).opacity(index == 0 ? 0.35 : 1)
                    IconButton(symbol: "arrow.down", help: "Move down", size: 26) { onMove(1) }.disabled(index == count - 1).opacity(index == count - 1 ? 0.35 : 1)
                    if running { ProgressView().controlSize(.small).frame(width: 26) } else {
                        IconButton(symbol: "play.fill", help: "Run “\(filter.name)” on existing mail", size: 26) { askRun(account) }
                    }
                    if filter.actions.contains(where: { $0.type == "forward" }) {
                        IconButton(symbol: "list.bullet.rectangle", help: "Divert log for \(filter.name)", size: 26, action: onDivertLog)
                    }
                    IconButton(symbol: "pencil", help: "Edit \(filter.name)", size: 26, action: onEdit)
                    IconButton(symbol: "trash", help: "Delete \(filter.name)", size: 26) { askDelete() }
                }
                Toggle("", isOn: Binding(get: { enabled }, set: setEnabled)).toggleStyle(.switch).labelsHidden().padding(.leading, 6)
                    .help(enabled ? "Pause \(filter.name)" : "Enable \(filter.name)")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .background(hover ? Color.washHover.opacity(0.6) : .clear)
        .onHover { hover = $0 }
        .onAppear { enabled = filter.enabled }
        .onChange(of: filter.enabled) { _, v in enabled = v }
        .confirmation($confirm)
        .sheet(item: $passwordPrompt) { PasswordPromptSheet(prompt: $0) }
    }

    private func setEnabled(_ v: Bool) {
        enabled = v
        Task {
            do { _ = try await model.api.updateFilter(filter.id, ["enabled": v]); model.saveState = .saved }
            catch let e as APIError where e.passwordRequired {
                // Re-enabling a forwarding filter re-authorises forwarding: the server wants the password.
                passwordPrompt = PasswordPrompt(title: "Turn forwarding back on?",
                                                message: "“\(filter.name)” forwards mail to another address. Enter your AuraMail password to enable it.") { pw in
                    do { _ = try await model.api.updateFilter(filter.id, ["enabled": true, "currentPassword": pw]); model.saveState = .saved; return nil }
                    catch { return error.localizedDescription }
                } cancelled: { enabled = false }
            }
            catch { enabled = !v; model.notify("Couldn’t update the filter", error) }
        }
    }

    private func askRun(_ account: Account?) {
        confirm = ConfirmRequest(title: "Run “\(filter.name)” on existing mail?",
                                 message: "Its actions will be applied to every matching message already in \(account?.email ?? "all your accounts").",
                                 confirmLabel: "Run now") {
            running = true
            Task {
                defer { running = false }
                do {
                    let r = try await model.api.runFilter(filter.id)
                    model.notify(r.affected > 0 ? "Applied to \(r.affected.formatted()) message\(r.affected == 1 ? "" : "s") (\(r.matched.formatted()) matched)" : "No existing messages matched")
                    await onChanged()
                    model.refresh()
                } catch { model.notify("Couldn’t run the filter", error) }
            }
        }
    }

    private func askDelete() {
        confirm = ConfirmRequest(title: "Delete “\(filter.name)”?", message: "Mail that was already sorted stays where it is.", confirmLabel: "Delete filter", destructive: true) {
            Task {
                do { try await model.api.deleteFilter(filter.id); model.notify("Filter deleted"); await onChanged() }
                catch { model.notify("Couldn’t delete the filter", error) }
            }
        }
    }
}
