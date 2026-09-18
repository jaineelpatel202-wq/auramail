import SwiftUI

let specialLabels = ["inbox": "Inbox", "sent": "Sent", "drafts": "Drafts", "trash": "Trash", "junk": "Junk", "archive": "Archive", "all": "All mail", "flagged": "Starred"]

struct FolderNode: Identifiable {
    let folder: Folder
    var children: [FolderNode]
    var id: String { folder.id }
}

/// Nest a flat folder list by parentId, preserving server order.
func buildFolderTree(_ folders: [Folder]) -> [FolderNode] {
    let ids = Set(folders.map(\.id))
    func children(of parent: String?) -> [FolderNode] {
        folders.filter { f in parent == nil ? (f.parentId == nil || !ids.contains(f.parentId!)) : f.parentId == parent }
            .map { FolderNode(folder: $0, children: children(of: $0.id)) }
    }
    return children(of: nil)
}

func flattenTree(_ nodes: [FolderNode], depth: Int = 0) -> [(Folder, Int)] {
    nodes.flatMap { [($0.folder, depth)] + flattenTree($0.children, depth: depth + 1) }
}

/// Per-account IMAP folder tree with create / rename / delete (web FolderTree).
struct FolderTreeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let account: Account

    enum Editing: Equatable { case rename(String), create(String?) }
    @State private var collapsed = Set<String>()
    @State private var editing: Editing?
    @State private var name = ""
    @State private var busy: String?
    @State private var confirm: ConfirmRequest?

    var body: some View {
        let folders = model.folders.filter { $0.accountId == account.id }
        let tree = buildFolderTree(folders)
        let delimiter = folders.first?.delimiter ?? "/"
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("\(folders.count) folder\(folders.count == 1 ? "" : "s") on the server · unread / total").auraFont(12).foregroundStyle(.ink3)
                Spacer()
                if tree.contains(where: { !$0.children.isEmpty }) {
                    Button(collapsed.isEmpty ? "Collapse all" : "Expand all") {
                        withAnimation(t.spring) {
                            collapsed = collapsed.isEmpty ? Set(folders.filter { f in folders.contains { $0.parentId == f.id } }.map(\.id)) : []
                        }
                    }
                    .auraButton(.ghost, .small)
                }
                Button { startCreate(nil) } label: { Label("New folder", systemImage: "folder.badge.plus") }.auraButton(.ghost, .small)
            }
            .padding(.horizontal, 4)

            if folders.isEmpty && editing != .create(nil) {
                EmptyState(symbol: "folder", title: "No folders yet", message: "Folders appear here after the first sync finishes.")
            } else {
                VStack(spacing: 1) {
                    if editing == .create(nil) { nameInput(depth: 0, placeholder: "New folder name") { create(parent: nil, delimiter: delimiter) } }
                    ForEach(tree) { node in nodeView(node, depth: 0, delimiter: delimiter) }
                }
            }
        }
        .confirmation($confirm)
    }

    private func nodeView(_ node: FolderNode, depth: Int, delimiter: String) -> AnyView {
        let f = node.folder
        let open = !collapsed.contains(f.id)
        return AnyView(VStack(spacing: 1) {
            if editing == .rename(f.id) {
                nameInput(depth: depth, placeholder: f.name) { rename(f, delimiter: delimiter) }
            } else {
                FolderRow(folder: f, depth: depth, hasChildren: !node.children.isEmpty, open: open, busy: busy == f.id,
                          toggle: { withAnimation(t.spring) { if open { collapsed.insert(f.id) } else { collapsed.remove(f.id) } } },
                          newChild: { startCreate(f.id) },
                          rename: { name = f.name; editing = .rename(f.id) },
                          delete: { askDelete(node) })
            }
            if editing == .create(f.id) {
                nameInput(depth: depth + 1, placeholder: "New folder name") { create(parent: f.id, delimiter: delimiter) }
            }
            if open {
                ForEach(node.children) { child in nodeView(child, depth: depth + 1, delimiter: delimiter) }
            }
        })
    }

    private func nameInput(depth: Int, placeholder: String, submit: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "folder.badge.plus").auraFont(14).foregroundStyle(t.accentText).frame(width: 20)
            AuraField(placeholder: placeholder, text: $name, onSubmit: submit)
                .onExitCommand { editing = nil }
            AsyncButton(title: "Save", kind: .primary, size: .small, busy: busy != nil) { submit() }
            Button("Cancel") { editing = nil }.auraButton(.ghost, .small)
        }
        .padding(.leading, CGFloat(6 + depth * 20) + 26).padding(.trailing, 6).padding(.vertical, 4)
    }

    private func startCreate(_ parent: String?) {
        name = ""
        editing = .create(parent)
        if let parent { collapsed.remove(parent) }
    }

    private func validate(_ n: String, _ delimiter: String) -> String? {
        if n.trimmingCharacters(in: .whitespaces).isEmpty { return "Enter a folder name" }
        if !delimiter.isEmpty && n.contains(delimiter) { return "Folder names can’t contain “\(delimiter)”" }
        return nil
    }

    private func create(parent: String?, delimiter: String) {
        let n = name.trimmingCharacters(in: .whitespaces)
        if let p = validate(n, delimiter) { model.notify(p); return }
        busy = parent ?? "root"
        Task {
            defer { busy = nil }
            do {
                _ = try await model.api.createFolder(accountId: account.id, name: n, parentId: parent)
                model.folders = try await model.api.folders()
                model.notify("Folder “\(n)” created")
                editing = nil
            } catch { model.notify("Couldn’t create the folder", error) }
        }
    }

    private func rename(_ f: Folder, delimiter: String) {
        let n = name.trimmingCharacters(in: .whitespaces)
        if n == f.name { editing = nil; return }
        if let p = validate(n, delimiter) { model.notify(p); return }
        busy = f.id
        Task {
            defer { busy = nil }
            do {
                _ = try await model.api.renameFolder(f.id, name: n)
                model.folders = try await model.api.folders()
                editing = nil
            } catch { model.notify("Couldn’t rename the folder", error) }
        }
    }

    private func askDelete(_ node: FolderNode) {
        let f = node.folder
        confirm = ConfirmRequest(
            title: "Delete “\(f.name)”?",
            message: "The folder\(node.children.isEmpty ? "" : ", its subfolders") and \(f.totalCount > 0 ? "all \(f.totalCount.formatted()) messages in it" : "any messages in it") will be deleted from the mail server. This can’t be undone.",
            confirmLabel: "Delete folder", destructive: true
        ) {
            busy = f.id
            Task {
                defer { busy = nil }
                do {
                    try await model.api.deleteFolder(f.id)
                    model.folders = try await model.api.folders()
                    model.notify("Folder “\(f.name)” deleted")
                    model.refresh()
                } catch { model.notify("Couldn’t delete the folder", error) }
            }
        }
    }
}

private struct FolderRow: View {
    @Environment(\.aura) private var t
    let folder: Folder
    let depth: Int
    let hasChildren: Bool
    let open: Bool
    let busy: Bool
    let toggle: () -> Void
    let newChild: () -> Void
    let rename: () -> Void
    let delete: () -> Void
    @State private var hover = false

    var body: some View {
        let f = folder
        let special = f.specialUse
        let tag = special.flatMap { s in f.name.lowercased() != (specialLabels[s] ?? "").lowercased() ? specialLabels[s] : nil }
        HStack(spacing: 6) {
            if hasChildren {
                Button(action: toggle) {
                    Image(systemName: "chevron.right").auraFont(10, .bold).foregroundStyle(.ink3).rotationEffect(.degrees(open ? 90 : 0)).frame(width: 20, height: 20)
                }
                .buttonStyle(.plain)
            } else {
                Color.clear.frame(width: 20, height: 20)
            }
            Image(systemName: special != nil ? mailboxIcon(special) : hasChildren && open ? "folder.fill" : f.selectable ? "folder" : "doc")
                .auraFont(13.5).foregroundStyle(special != nil ? t.accentText : Color.ink2).frame(width: 20)
            Text(f.name).auraFont(13.5).italic(!f.selectable).foregroundStyle(f.selectable ? Color.ink : Color.ink2).lineLimit(1).help(f.path)
            if let tag { Pill(text: tag) }
            if !f.selectable { Text("container").auraFont(11).foregroundStyle(.ink3) }
            Spacer(minLength: 6)
            if busy {
                ProgressView().controlSize(.small)
            } else if hover {
                HStack(spacing: 0) {
                    IconButton(symbol: "folder.badge.plus", help: "New folder inside \(f.name)", size: 26, action: newChild)
                    if special == nil {
                        IconButton(symbol: "pencil", help: "Rename \(f.name)", size: 26, action: rename)
                        IconButton(symbol: "trash", help: "Delete \(f.name)", size: 26, action: delete)
                    }
                }
            }
            HStack(spacing: 8) {
                if f.unreadCount > 0 {
                    Text(f.unreadCount.formatted()).auraFont(11, .semibold).foregroundStyle(t.accentText)
                        .padding(.horizontal, 6).frame(height: 18).background(t.accentSoft, in: Capsule())
                }
                if f.selectable { Text(f.totalCount.formatted()).auraFont(12).monospacedDigit().foregroundStyle(.ink3) }
            }
            .frame(width: 92, alignment: .trailing)
        }
        .padding(.leading, CGFloat(6 + depth * 20)).padding(.trailing, 8)
        .frame(minHeight: 36)
        .background(hover ? Color.washHover : .clear, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .onHover { hover = $0 }
    }
}
