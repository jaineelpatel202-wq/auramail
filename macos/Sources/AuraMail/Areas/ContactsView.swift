import SwiftUI

/// Contacts (web features/contacts): searchable list with domain & TLD facets, favourites, sort, and a detail pane.
struct ContactsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var data: ContactsResponse?
    @State private var query = ""
    @State private var domain: String?
    @State private var tld: String?
    @State private var favorites = false
    @State private var sort = "recent"
    @State private var selected: String?
    @State private var error: String?
    @State private var adding = false
    @State private var reload = 0

    private var key: String { "\(query)|\(domain ?? "")|\(tld ?? "")|\(favorites)|\(sort)|\(reload)" }

    var body: some View {
        HStack(spacing: 10) {
            VStack(spacing: 0) {
                header
                Rectangle().fill(Color.hairline).frame(height: 1)
                HStack(spacing: 0) {
                    facets.frame(width: 200)
                    Rectangle().fill(Color.hairline).frame(width: 1)
                    list
                }
            }
            .glass(20)
            Group {
                if let id = selected, let c = data?.contacts.first(where: { $0.id == id }) {
                    ContactDetail(contact: c) { updated in
                        if let i = data?.contacts.firstIndex(where: { $0.id == updated.id }) { data?.contacts[i] = updated }
                    } deleted: { selected = nil; reload += 1 }
                    .id(c.id)
                } else {
                    EmptyState(symbol: "person.crop.circle", title: "Select a contact", message: "See how often you email them, add notes, or start a new message.")
                        .frame(maxHeight: .infinity)
                }
            }
            .frame(width: 360)
            .frame(maxHeight: .infinity)
            .glass(20)
        }
        .sheet(isPresented: $adding) { AddContactSheet { c in reload += 1; selected = c.id } }
        .debugHook(model) { a in if a == "contact-first" { selected = data?.contacts.first { $0.email.contains("priya") }?.id ?? data?.contacts.first?.id } }
        .task(id: key) { await load() }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Contacts").auraFont(20, .bold)
                    Text(data.map { "\($0.total.formatted()) contact\($0.total == 1 ? "" : "s")" } ?? " ").auraFont(12).foregroundStyle(.ink2)
                }
                Spacer()
                Button { adding = true } label: { Label("Add contact", systemImage: "person.badge.plus") }.auraButton(.primary, .small)
            }
            HStack(spacing: 8) {
                SearchField(text: $query, prompt: "Search names, addresses, domains")
                Button { favorites.toggle() } label: {
                    Label("Favourites", systemImage: favorites ? "star.fill" : "star").auraFont(12, .medium)
                        .foregroundStyle(favorites ? Color.white : Color.ink2)
                        .padding(.horizontal, 10).frame(height: 30)
                        .background(favorites ? AnyShapeStyle(t.accent) : AnyShapeStyle(Color.washActive), in: Capsule())
                }
                .buttonStyle(.plain)
                Segmented(options: [.init(value: "recent", label: "Recent"), .init(value: "name", label: "Name"), .init(value: "frequency", label: "Frequency")],
                          selection: sort, small: true) { sort = $0 }
            }
            if domain != nil || tld != nil {
                HStack(spacing: 6) {
                    if let domain { chip(domain) { self.domain = nil } }
                    if let tld { chip("Extension \(tld)") { self.tld = nil } }
                }
            }
        }
        .padding(.horizontal, 16).padding(.top, 36).padding(.bottom, 12)
    }

    private func chip(_ label: String, _ remove: @escaping () -> Void) -> some View {
        HStack(spacing: 5) {
            Text(label).auraFont(12, .semibold)
            Button(action: remove) { Image(systemName: "xmark").font(.system(size: 8, weight: .bold)) }.buttonStyle(.plain)
        }
        .foregroundStyle(t.accentText).padding(.horizontal, 9).frame(height: 24).background(t.accentSoft, in: Capsule())
    }

    private var facets: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                facetHeader("Domains")
                ForEach((data?.domains ?? []).prefix(40), id: \.self) { f in
                    facetRow(f.domain ?? "", f.count, domain == f.domain) { domain = domain == f.domain ? nil : f.domain }
                }
                facetHeader("Extensions")
                ForEach(data?.tlds ?? [], id: \.self) { f in
                    facetRow(f.tld ?? "", f.count, tld == f.tld) { tld = tld == f.tld ? nil : f.tld }
                }
            }
            .padding(8)
        }
    }

    private func facetHeader(_ s: String) -> some View { Text(s).auraFont(11.5, .semibold).foregroundStyle(.ink3).padding(.horizontal, 8).padding(.top, 10).padding(.bottom, 2) }

    private func facetRow(_ label: String, _ count: Int, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(label).auraFont(12.5, on ? .semibold : .regular).foregroundStyle(on ? Color.white : Color.ink).lineLimit(1)
                Spacer()
                Text("\(count)").auraFont(11.5).monospacedDigit().foregroundStyle(on ? Color.white : Color.ink3)
            }
            .padding(.horizontal, 8).frame(height: 26)
            .background(on ? AnyShapeStyle(t.accent) : AnyShapeStyle(Color.clear), in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle(selected: on, radius: 7))
    }

    @ViewBuilder private var list: some View {
        if let error {
            ErrorState(title: "Couldn’t load contacts", message: error) { reload += 1 }.frame(maxHeight: .infinity)
        } else if let data {
            if data.contacts.isEmpty {
                EmptyState(symbol: "person.2", title: query.isEmpty && domain == nil && tld == nil && !favorites ? "No contacts yet" : "No matches",
                           message: "Contacts are collected automatically from the mail you send and receive.").frame(maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(data.contacts) { c in
                            let on = selected == c.id
                            HStack(spacing: 11) {
                                Avatar(address: Address(name: c.name, address: c.email), size: 34)
                                VStack(alignment: .leading, spacing: 1) {
                                    HStack(spacing: 5) {
                                        Text(c.display).auraFont(13.5, .semibold).foregroundStyle(.ink).lineLimit(1)
                                        if c.isFavorite { Image(systemName: "star.fill").auraFont(10).foregroundStyle(.orange) }
                                    }
                                    Text(c.email).auraFont(12).foregroundStyle(.ink2).lineLimit(1)
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 1) {
                                    Text("\(c.receivedCount + c.sentCount) email\(c.receivedCount + c.sentCount == 1 ? "" : "s")").auraFont(11.5).foregroundStyle(.ink2)
                                    Text(shortDate(c.lastSeenAt)).auraFont(11).foregroundStyle(.ink3)
                                }
                            }
                            .padding(.horizontal, 10).padding(.vertical, 8)
                            .background(on ? t.accentSoft : .clear, in: RoundedRectangle(cornerRadius: 11))
                            .contentShape(Rectangle())
                            .onTapGesture { selected = c.id }
                        }
                    }
                    .padding(6)
                }
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func load() async {
        try? await Task.sleep(for: .milliseconds(180))
        if Task.isCancelled { return }
        do { data = try await model.api.contacts(q: query, domain: domain, tld: tld, favorite: favorites, sort: sort); error = nil }
        catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
}

private struct ContactDetail: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    let contact: Contact
    let updated: (Contact) -> Void
    let deleted: () -> Void
    @State private var name = ""
    @State private var notes = ""
    @State private var confirm: ConfirmRequest?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(spacing: 10) {
                    Avatar(address: Address(name: contact.name, address: contact.email), size: 72)
                    Text(contact.display).auraFont(19, .bold).multilineTextAlignment(.center)
                    Text(contact.email).auraFont(13).foregroundStyle(.ink2).textSelection(.enabled)
                    HStack(spacing: 8) {
                        Button { model.area = .mail; model.compose = ComposeDraft(to: [Address(name: contact.name, address: contact.email)]) } label: { Label("Email", systemImage: "square.and.pencil") }.auraButton(.primary, .small)
                        Button { model.area = .mail; model.searchText = "from:\(contact.email)"; model.runSearch() } label: { Label("View emails", systemImage: "tray") }.auraButton(.secondary, .small)
                        IconButton(symbol: contact.isFavorite ? "star.fill" : "star", help: contact.isFavorite ? "Remove from favourites" : "Add to favourites",
                                   tint: contact.isFavorite ? .orange : nil) { save(["isFavorite": !contact.isFavorite]) }
                    }
                }
                .frame(maxWidth: .infinity)
                Grid(horizontalSpacing: 10, verticalSpacing: 10) {
                    GridRow { stat("Received", "\(contact.receivedCount)"); stat("Sent", "\(contact.sentCount)") }
                    GridRow { stat("First seen", fullDate(contact.firstSeenAt)); stat("Last seen", timeAgo(contact.lastSeenAt)) }
                }
                if !contact.accountIds.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Accounts").auraFont(12, .semibold).foregroundStyle(.ink3)
                        ForEach(contact.accountIds, id: \.self) { id in
                            if let a = model.account(id) { HStack(spacing: 7) { Circle().fill(Color(hex: a.color)).frame(width: 8, height: 8); Text(a.email).auraFont(12.5) } }
                        }
                    }
                }
                FormField(label: "Name") {
                    AuraField(placeholder: "Add a name", text: $name, onSubmit: saveName, onBlur: saveName)
                }
                FormField(label: "Notes", hint: "Only you can see these notes.") {
                    TextEditor(text: $notes).font(.system(size: 13)).scrollContentBackground(.hidden).padding(6).frame(height: 110)
                        .background(Color.inputFill, in: RoundedRectangle(cornerRadius: 9)).overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Color.inputBorder))
                    Button("Save notes") { save(["notes": notes]) }.auraButton(.secondary, .small).disabled(notes == contact.notes)
                }
                Text(contact.source == "manual" ? "Added by you" : "Collected automatically from your mail").auraFont(11.5).foregroundStyle(.ink3)
                Button { askDelete() } label: { Label("Delete contact", systemImage: "trash") }.auraButton(.dangerGhost, .small)
            }
            .padding(20).padding(.top, 20)
        }
        .confirmation($confirm)
        .onAppear { name = contact.name; notes = contact.notes }
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).auraFont(11.5).foregroundStyle(.ink3)
            Text(value).auraFont(15, .semibold).foregroundStyle(.ink)
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading).card(10)
    }

    private func saveName() { if name != contact.name { save(["name": name.trimmingCharacters(in: .whitespaces)]) } }

    private func save(_ patch: [String: Any]) {
        Task {
            do { updated(try await model.api.updateContact(contact.id, patch)) } catch { model.show(error.localizedDescription) }
        }
    }

    private func askDelete() {
        confirm = ConfirmRequest(title: "Delete \(contact.display)?", message: "The contact and your notes are removed. They may reappear if you exchange mail again.", confirmLabel: "Delete", destructive: true) {
            Task { do { try await model.api.deleteContact(contact.id); deleted() } catch { model.show(error.localizedDescription) } }
        }
    }
}

private struct AddContactSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let added: (Contact) -> Void
    @State private var email = ""
    @State private var name = ""
    @State private var notes = ""
    @State private var error: String?

    var body: some View {
        SheetScaffold(title: "Add a contact", width: 440) {
            VStack(alignment: .leading, spacing: 14) {
                FormField(label: "Email", error: error) { AuraField(placeholder: "name@example.com", text: $email) }
                FormField(label: "Name") { AuraField(placeholder: "Optional", text: $name) }
                FormField(label: "Notes") { AuraField(placeholder: "Optional", text: $notes) }
            }
        } footer: {
            Spacer()
            Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
            AsyncButton(title: "Add contact", kind: .primary) {
                guard isValidEmail(email) else { error = "Enter a valid email address"; return }
                do { added(try await model.api.createContact(email: email.trimmingCharacters(in: .whitespaces), name: name, notes: notes)); dismiss() }
                catch { self.error = error.localizedDescription }
            }
        }
    }
}
