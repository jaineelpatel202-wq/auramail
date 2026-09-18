import SwiftUI

/// Sidebar favourites (settings.sidebar.favorites) and custom labels (/labels).
struct LabelsSettings: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var editingLabel: LabelSeed?
    @State private var confirm: ConfirmRequest?

    struct LabelSeed: Identifiable { let id = UUID(); var label: MailLabel? }

    var body: some View {
        let favs = model.settings.sidebar.favorites
        let resolved = favs.compactMap { f in resolveFavorite(f).map { (f, $0) } }
        SectionPage(section: .labels) {
            SettingsGroup(title: "Favourites", description: "Pinned at the top of the mail sidebar, in this order.") {
                Menu {
                    let missing = AppModel.unified.filter { !favs.contains(.mailbox($0.0)) }
                    if !missing.isEmpty {
                        Section("Mailboxes") { ForEach(missing, id: \.0) { m in Button(m.0 == "inbox" ? "All inboxes" : m.1) { add(.mailbox(m.0)) } } }
                    }
                    let labels = model.labels.filter { !favs.contains(.label($0.id)) }
                    if !labels.isEmpty { Section("Labels") { ForEach(labels) { l in Button(l.name) { add(.label(l.id)) } } } }
                    ForEach(model.accounts) { a in
                        let folders = model.folders.filter { $0.accountId == a.id && $0.selectable && !favs.contains(.folder($0.id)) }
                        if !folders.isEmpty {
                            Menu(a.title) { ForEach(folders) { f in Button(f.path.replacingOccurrences(of: f.delimiter ?? "/", with: " / ")) { add(.folder(f.id)) } } }
                        }
                    }
                } label: { Label("Add", systemImage: "plus") }
                    .menuStyle(.borderlessButton).fixedSize()
                    .auraFont(12.5, .semibold)
            } content: {
                SettingsCard {
                    if resolved.isEmpty {
                        Text("Nothing pinned. Add mailboxes, folders and labels with the Add menu — or right-click them in the sidebar.")
                            .auraFont(12.5).foregroundStyle(.ink3).padding(16)
                    }
                    ForEach(Array(resolved.enumerated()), id: \.element.0) { i, pair in
                        let (item, r) = pair
                        HoverRow { hover in
                            HStack(spacing: 12) {
                                Image(systemName: r.symbol).auraFont(14, .medium).foregroundStyle(r.tint ?? t.accentText).frame(width: 22)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(r.title).auraFont(13.5, .medium).foregroundStyle(.ink)
                                    if let sub = r.subtitle { Text(sub).auraFont(12).foregroundStyle(.ink3) }
                                }
                                Spacer()
                                if hover {
                                    IconButton(symbol: "arrow.up", help: "Move up", size: 26) { move(item, -1) }.disabled(i == 0).opacity(i == 0 ? 0.35 : 1)
                                    IconButton(symbol: "arrow.down", help: "Move down", size: 26) { move(item, 1) }.disabled(i == resolved.count - 1).opacity(i == resolved.count - 1 ? 0.35 : 1)
                                }
                                IconButton(symbol: "minus.circle", help: "Remove from Favourites", size: 26) { model.toggleFavorite(item) }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 9)
                        }
                    }
                }
                if !favs.contains(where: { if case .mailbox = $0 { return true }; return false }) {
                    Button("Restore built-in mailboxes") { model.setFavorites(FavoriteItem.defaults + favs) }.auraButton(.ghost, .small)
                }
            }

            SettingsGroup(title: "Labels", description: "Labels work across all your accounts and stay in AuraMail — they’re never written to your mail servers.") {
                Button { editingLabel = LabelSeed(label: nil) } label: { Label("New label", systemImage: "plus") }.auraButton(.secondary, .small)
            } content: {
                SettingsCard {
                    if model.labels.isEmpty {
                        EmptyState(symbol: "tag", title: "No labels yet", message: "Create labels to tag emails from any account — like “Receipts”, “Travel” or “Waiting on reply”.")
                    }
                    ForEach(Array(model.labels.enumerated()), id: \.element.id) { i, l in
                        HoverRow { hover in
                            HStack(spacing: 12) {
                                Image(systemName: "tag.fill").auraFont(14).foregroundStyle(Accent.swatch(l.color)).frame(width: 22)
                                LabelChip(name: l.name, color: l.color)
                                if l.unreadCount > 0 { Text("\(l.unreadCount) unread").auraFont(12).foregroundStyle(.ink3) }
                                Spacer()
                                if hover {
                                    IconButton(symbol: "arrow.up", help: "Move up", size: 26) { moveLabel(i, -1) }.disabled(i == 0).opacity(i == 0 ? 0.35 : 1)
                                    IconButton(symbol: "arrow.down", help: "Move down", size: 26) { moveLabel(i, 1) }.disabled(i == model.labels.count - 1).opacity(i == model.labels.count - 1 ? 0.35 : 1)
                                    IconButton(symbol: "pencil", help: "Rename or recolour", size: 26) { editingLabel = LabelSeed(label: l) }
                                    IconButton(symbol: "trash", help: "Delete label", size: 26) { askDelete(l) }
                                }
                                IconButton(symbol: model.isFavorite(.label(l.id)) ? "star.fill" : "star", help: model.isFavorite(.label(l.id)) ? "Remove from Favourites" : "Add to Favourites",
                                           tint: model.isFavorite(.label(l.id)) ? .orange : nil, size: 26) { model.toggleFavorite(.label(l.id)) }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 9)
                        }
                    }
                }
            }
        }
        .sheet(item: $editingLabel) { LabelEditor(label: $0.label) }
        .debugHook(model) { a in if a == "new-label" { editingLabel = LabelSeed(label: nil) } else if a == "dismiss" { editingLabel = nil } }
        .confirmation($confirm)
        .task { model.reloadLabels() }
    }

    struct Resolved { let title: String; let subtitle: String?; let symbol: String; let tint: Color? }

    private func resolveFavorite(_ f: FavoriteItem) -> Resolved? {
        switch f {
        case .mailbox(let m):
            guard let box = AppModel.unified.first(where: { $0.0 == m }) else { return nil }
            return Resolved(title: m == "inbox" ? "All inboxes" : box.1, subtitle: "Every account", symbol: box.2, tint: nil)
        case .folder(let id):
            guard let folder = model.folder(id) else { return nil }
            return Resolved(title: folder.name, subtitle: [model.account(folder.accountId)?.email, folder.path].compactMap { $0 }.joined(separator: " · "),
                            symbol: mailboxIcon(folder.specialUse), tint: nil)
        case .label(let id):
            guard let l = model.label(id) else { return nil }
            return Resolved(title: l.name, subtitle: "Label", symbol: "tag.fill", tint: Accent.swatch(l.color))
        }
    }

    private func add(_ item: FavoriteItem) { model.setFavorites(model.settings.sidebar.favorites + [item]) }

    private func move(_ item: FavoriteItem, _ dir: Int) {
        var list = model.settings.sidebar.favorites
        // Only resolvable items are shown; keep unresolved ones (e.g. folders still loading) at the end.
        let shown = list.filter { resolveFavorite($0) != nil }
        let hidden = list.filter { resolveFavorite($0) == nil }
        var ordered = shown
        guard let i = ordered.firstIndex(of: item), ordered.indices.contains(i + dir) else { return }
        ordered.swapAt(i, i + dir)
        list = ordered + hidden
        model.setFavorites(list)
    }

    private func moveLabel(_ i: Int, _ dir: Int) {
        var list = model.labels
        guard list.indices.contains(i + dir) else { return }
        list.swapAt(i, i + dir)
        for n in list.indices { list[n].sortOrder = n }
        withAnimation(t.spring) { model.labels = list }
        Task {
            do { for (n, l) in list.enumerated() { _ = try await model.api.updateLabel(l.id, ["sortOrder": n]) }; model.saveState = .saved }
            catch { model.notify("Couldn’t reorder labels", error) }
            model.reloadLabels()
        }
    }

    private func askDelete(_ l: MailLabel) {
        confirm = ConfirmRequest(title: "Delete the label “\(l.name)”?", message: "The label is removed from every email. The emails themselves are not deleted.",
                                 confirmLabel: "Delete label", destructive: true) {
            Task {
                do {
                    try await model.api.deleteLabel(l.id)
                    if model.isFavorite(.label(l.id)) { model.toggleFavorite(.label(l.id)) }
                    model.labels.removeAll { $0.id == l.id }
                    model.notify("Label deleted")
                    model.refresh()
                } catch { model.notify("Couldn’t delete the label", error) }
            }
        }
    }
}

/// Create / rename / recolour a label.
struct LabelEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let label: MailLabel?
    @State private var name = ""
    @State private var color = "blue"
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        SheetScaffold(title: label == nil ? "New label" : "Edit label", width: 480) {
            VStack(alignment: .leading, spacing: 18) {
                FormField(label: "Name", error: error) {
                    AuraField(placeholder: "e.g. Receipts", text: $name, onSubmit: { Task { await save() } })
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Color").auraFont(12.5, .semibold)
                    AccentSwatches(selection: color, size: 22, named: { Accent.swatch($0) }) { color = $0 }
                }
                if !name.trimmingCharacters(in: .whitespaces).isEmpty {
                    HStack(spacing: 8) {
                        Text("Preview").auraFont(12).foregroundStyle(.ink3)
                        LabelChip(name: name.trimmingCharacters(in: .whitespaces), color: color)
                    }
                }
            }
        } footer: {
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
            AsyncButton(title: label == nil ? "Create label" : "Save", kind: .primary, busy: saving) { await save() }
                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
        }
        .onAppear {
            name = label?.name ?? ""
            color = label?.color ?? Accent.names[model.labels.count % Accent.names.count]
        }
    }

    private func save() async {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { error = "Enter a name"; return }
        if model.labels.contains(where: { $0.name.lowercased() == n.lowercased() && $0.id != label?.id }) { error = "A label with that name already exists"; return }
        saving = true
        defer { saving = false }
        do {
            if let label { _ = try await model.api.updateLabel(label.id, ["name": n, "color": color]) } else { _ = try await model.api.createLabel(name: n, color: color) }
            model.labels = try await model.api.labels().sorted { ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0) }
            model.notify(label == nil ? "Label “\(n)” created" : "Label saved")
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}
