import SwiftUI

/// Add-account wizard: provider → sign in → verify → done (web AccountWizard).
struct AccountWizard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.aura) private var t

    enum Step: Int { case provider, details, test, done }

    @State private var step = Step.provider
    @State private var presets: [ProviderPreset] = []
    @State private var presetsError: String?
    @State private var preset: ProviderPreset?
    @State private var email = ""
    @State private var displayName = ""
    @State private var password = ""
    @State private var color = HexColorPicker.presets[0]
    @State private var syncDays = 90
    @State private var imap = EndpointDraft()
    @State private var smtp = EndpointDraft()
    @State private var separateSmtp = false
    @State private var smtpPassword = ""
    @State private var advanced = false
    @State private var hostsTouched = false
    @State private var userTouched = (imap: false, smtp: false)
    @State private var testing = false
    @State private var result: ConnectionTestResult?
    @State private var testError: String?
    @State private var saving = false
    @State private var saveError: String?
    @State private var created: Account?

    private var isCustom: Bool { preset?.id == "custom" || preset?.imap.host.isEmpty == true }
    private var detailsValid: Bool {
        isValidEmail(email) && !password.isEmpty && !imap.host.isEmpty && !smtp.host.isEmpty && imap.port > 0 && smtp.port > 0
    }
    private var bothOk: Bool { result?.imap.ok == true && result?.smtp.ok == true }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                Group {
                    switch step {
                    case .provider: providerStep
                    case .details: detailsStep
                    case .test: testStep
                    case .done: doneStep
                    }
                }
                .padding(.horizontal, 26).padding(.bottom, 20)
                .id(step)
                .transition(t.reduceMotion ? .opacity : .asymmetric(insertion: .offset(x: 14).combined(with: .opacity), removal: .opacity))
            }
            .scrollBounceBehavior(.basedOnSize)
            Rectangle().fill(Color.hairline).frame(height: 1)
            footer.padding(.horizontal, 22).padding(.vertical, 14)
        }
        .frame(width: 700, height: 600)
        .background(Color.glassStrong)
        .animation(t.spring, value: step)
        .debugHook(model) { a in if a == "wizard-custom", let p = presets.last { choose(p); email = "sam@example.com"; displayName = "Sam Rivera" } }
        .task {
            color = HexColorPicker.presets[model.accounts.count % HexColorPicker.presets.count]
            do { presets = try await model.api.presets() } catch { presetsError = error.localizedDescription }
        }
    }

    /* ───────── Header / footer ───────── */

    private var header: some View {
        HStack(alignment: .center, spacing: 12) {
            if step == .details || (step == .test && !testing) {
                IconButton(symbol: "chevron.left", help: "Back", size: 30) { step = step == .test ? .details : .provider }
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(step == .done ? "Account added" : "Add an email account").auraFont(18, .semibold).foregroundStyle(.ink)
                Text(subtitle).auraFont(12.5).foregroundStyle(.ink2)
            }
            Spacer()
            if step != .done {
                HStack(spacing: 8) {
                    ForEach(Array(["Provider", "Sign in", "Verify"].enumerated()), id: \.offset) { i, label in
                        HStack(spacing: 6) {
                            ZStack {
                                Circle().fill(i < step.rawValue ? t.accent : i == step.rawValue ? t.accentSoft : Color.washActive)
                                if i < step.rawValue { Image(systemName: "checkmark").font(.system(size: 10, weight: .heavy)).foregroundStyle(.white) }
                                else { Text("\(i + 1)").auraFont(11, .semibold).foregroundStyle(i == step.rawValue ? t.accentText : Color.ink2) }
                            }
                            .frame(width: 22, height: 22)
                            .overlay(Circle().strokeBorder(i == step.rawValue ? t.accent : .clear))
                            Text(label).auraFont(12, .medium).foregroundStyle(i == step.rawValue ? Color.ink : Color.ink3)
                            if i < 2 { Rectangle().fill(Color.hairline).frame(width: 16, height: 1) }
                        }
                    }
                }
            }
        }
        .padding(.horizontal, 22).padding(.top, 20).padding(.bottom, 14)
    }

    private var subtitle: String {
        switch step {
        case .provider: return "Choose your email provider."
        case .details: return preset.map { "Sign in to \($0.name)." } ?? "Sign in."
        case .test: return "Checking that AuraMail can receive and send mail."
        case .done: return "Your mail is on its way."
        }
    }

    @ViewBuilder private var footer: some View {
        HStack(spacing: 10) {
            if step == .done {
                Button { resetForAnother() } label: { Label("Add another", systemImage: "plus") }.auraButton(.ghost)
                Spacer()
                Button("Done") { dismiss() }.auraButton(.primary).keyboardShortcut(.defaultAction)
            } else {
                Button("Cancel") { dismiss() }.auraButton(.ghost).keyboardShortcut(.cancelAction)
                Spacer()
                if step == .details {
                    Button("Continue") { Task { await runTest() } }.auraButton(.primary).disabled(!detailsValid).keyboardShortcut(.defaultAction)
                }
                if step == .test && !testing {
                    if bothOk {
                        AsyncButton(title: "Add account", kind: .primary, busy: saving) { await save() }.keyboardShortcut(.defaultAction)
                    } else {
                        AsyncButton(title: "Add anyway", kind: .ghost, busy: saving) { await save() }
                        Button("Test again") { Task { await runTest() } }.auraButton(.secondary)
                    }
                }
            }
        }
    }

    /* ───────── Steps ───────── */

    private var providerStep: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 10) {
                MailboxSignInButtons { email in signedIn(email) }
                Text("Gmail, Microsoft 365 and NHSmail no longer accept passwords for mail apps — sign in and AuraMail is granted access without ever seeing your password.")
                    .auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 12) {
                Rectangle().fill(Color.hairline).frame(height: 1)
                Text("or set up with a password").auraFont(11.5, .medium).foregroundStyle(.ink2).fixedSize()
                Rectangle().fill(Color.hairline).frame(height: 1)
            }
            if let presetsError {
                ErrorState(title: "Couldn’t load email providers", message: presetsError) {
                    Task { do { presets = try await model.api.presets(); self.presetsError = nil } catch { self.presetsError = error.localizedDescription } }
                }
            } else if presets.isEmpty {
                ProgressView().frame(maxWidth: .infinity).padding(40)
            } else {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 4), spacing: 12) {
                    ForEach(presets) { p in ProviderTile(preset: p) { choose(p) } }
                }
            }
        }
        .padding(.top, 6)
    }

    private var detailsStep: some View {
        VStack(alignment: .leading, spacing: 18) {
            if let note = preset?.note {
                Callout(symbol: "info.circle.fill") { Text(note) }
            }
            HStack(alignment: .top, spacing: 14) {
                FormField(label: "Email address", error: email.count > 3 && email.contains("@") && !isValidEmail(email) ? "That doesn’t look like an email address" : nil) {
                    AuraField(placeholder: "you@example.com", text: Binding(get: { email }, set: setEmail))
                }
                FormField(label: "Display name", hint: "Shown to people you email.") {
                    AuraField(placeholder: "Alex Morgan", text: $displayName)
                }
            }
            FormField(label: preset?.note?.lowercased().contains("app") == true ? "App password" : "Password", hint: "Stored encrypted on this server and never shown again.") {
                AuraField(placeholder: "", text: $password, secure: true, onSubmit: { if detailsValid { Task { await runTest() } } })
            }
            HStack(alignment: .top, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Color").auraFont(12.5, .semibold).foregroundStyle(.ink)
                    HexColorPicker(value: color) { color = $0 }
                }
                Spacer()
                FormField(label: "Download mail from") {
                    MenuPicker(options: syncWindows.map { ($0.0, $0.1) }, selection: syncDays, width: 180) { syncDays = $0 }
                }
                .frame(width: 190)
            }
            .padding(16).card(14)

            VStack(alignment: .leading, spacing: 0) {
                Button { withAnimation(t.spring) { advanced.toggle() } } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Advanced settings").auraFont(13.5, .medium).foregroundStyle(.ink)
                            Text(imap.host.isEmpty ? "Server names, ports and security" : "\(imap.host):\(imap.port) · \(smtp.host.isEmpty ? "—" : smtp.host):\(smtp.port)")
                                .auraFont(12).foregroundStyle(.ink2)
                        }
                        Spacer()
                        Image(systemName: "chevron.down").auraFont(11, .bold).foregroundStyle(.ink2).rotationEffect(.degrees(advanced ? 180 : 0))
                    }
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if advanced {
                    Rectangle().fill(Color.hairline).frame(height: 1)
                    HStack(alignment: .top, spacing: 20) {
                        EndpointFields(kind: "imap", value: Binding(get: { imap }, set: { v in
                            if v.user != imap.user { userTouched.imap = true }
                            if v.host != imap.host { hostsTouched = true }
                            imap = v
                        }), hidePassword: true, userPlaceholder: email.isEmpty ? "you@example.com" : email)
                        VStack(alignment: .leading, spacing: 12) {
                            EndpointFields(kind: "smtp", value: Binding(get: { smtp }, set: { v in
                                if v.user != smtp.user { userTouched.smtp = true }
                                if v.host != smtp.host { hostsTouched = true }
                                smtp = v
                            }), hidePassword: true, userPlaceholder: email.isEmpty ? "you@example.com" : email)
                            Toggle("Use a different password for sending", isOn: $separateSmtp).toggleStyle(.checkbox).auraFont(12.5)
                            if separateSmtp { AuraField(placeholder: "SMTP password", text: $smtpPassword, secure: true) }
                        }
                    }
                    .padding(16)
                }
            }
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.hairline))
        }
        .padding(.top, 4)
    }

    private var testStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            ConnectionChecks(running: testing, result: result, error: testError, hosts: (imap.host, smtp.host))
            if !testing && (result != nil || testError != nil) && !bothOk {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Things to check").auraFont(13, .semibold).foregroundStyle(.ink)
                    ForEach(["Many providers need an **app password** instead of your normal password.",
                             "Make sure IMAP access is enabled in your mailbox settings.",
                             "Double-check the server names, ports and security under Advanced settings."], id: \.self) { tip in
                        HStack(alignment: .top, spacing: 8) { Text("•"); Text(.init(tip)) }.auraFont(12.5).foregroundStyle(.ink2)
                    }
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading).card(12)
            }
            if let saveError { Text(saveError).auraFont(12.5, .medium).foregroundStyle(.danger) }
        }
        .padding(.top, 8)
    }

    private var doneStep: some View {
        let status = created.flatMap { model.status($0.id) }
        let progress = status?.sync.progress
        let pct = progress.flatMap { $0.total > 0 ? min(1, Double($0.done) / Double($0.total)) : nil }
        let finished = status.map { !$0.sync.inProgress && $0.sync.lastSyncAt != nil } ?? false
        return VStack(spacing: 18) {
            ZStack {
                Circle().fill(LinearGradient(colors: [Color(hex: created?.color ?? color), t.accent], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 84, height: 84)
                    .shadow(color: t.accent.opacity(0.4), radius: 18, y: 10)
                Image(systemName: "checkmark").font(.system(size: 36, weight: .bold)).foregroundStyle(.white)
            }
            .transition(.scale.combined(with: .opacity))
            VStack(spacing: 3) {
                Text(created?.title ?? "").auraFont(20, .semibold).foregroundStyle(.ink)
                Text(created?.email ?? "").auraFont(13.5).foregroundStyle(.ink2)
            }
            VStack(spacing: 8) {
                HStack(spacing: 7) {
                    if finished { Image(systemName: "checkmark").foregroundStyle(.success) } else { ProgressView().controlSize(.small) }
                    Text(finished ? "Your mail is ready" : "Syncing your mail…").auraFont(13.5, .medium).foregroundStyle(.ink)
                }
                ProgressView(value: finished ? 1 : pct ?? 0.08).tint(t.accent).frame(width: 320)
                Text(finished ? "You can close this window." : progress.map { "Syncing \($0.folder)" } ?? "This can take a few minutes for large mailboxes. You can close this window.")
                    .auraFont(12).foregroundStyle(.ink3).multilineTextAlignment(.center).frame(maxWidth: 360)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 40)
        .task(id: created?.id) {
            // Keep status fresh while this step is visible (SSE also updates it).
            while !Task.isCancelled, created != nil {
                model.reloadStatuses()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    /* ───────── Logic ───────── */

    /// A mailbox was linked with Google/Microsoft — skip the password steps and show the sync progress.
    private func signedIn(_ email: String) {
        guard let linked = model.accounts.first(where: { $0.email.lowercased() == email.lowercased() }) else { return }
        created = linked
        step = .done
        model.reloadFolders()
        model.reloadStatuses()
    }

    private func choose(_ p: ProviderPreset) {
        preset = p
        imap.host = p.imap.host; imap.port = p.imap.port; imap.secure = p.imap.secure
        smtp.host = p.smtp.host; smtp.port = p.smtp.port; smtp.secure = p.smtp.secure
        hostsTouched = false
        advanced = p.id == "custom" || p.imap.host.isEmpty
        step = .details
    }

    private func setEmail(_ v: String) {
        email = v
        let trimmed = v.trimmingCharacters(in: .whitespaces)
        if !userTouched.imap { imap.user = trimmed }
        if !userTouched.smtp { smtp.user = trimmed }
        if isCustom, !hostsTouched, let domain = trimmed.split(separator: "@").dropFirst().first.map({ String($0).lowercased() }), domain.contains(".") {
            imap.host = "imap.\(domain)"
            smtp.host = "smtp.\(domain)"
        }
    }

    private func payload() -> [String: Any] {
        let user = email.trimmingCharacters(in: .whitespaces)
        var i = imap, s = smtp
        if i.user.trimmingCharacters(in: .whitespaces).isEmpty { i.user = user }
        if s.user.trimmingCharacters(in: .whitespaces).isEmpty { s.user = user }
        i.password = password
        s.password = separateSmtp && !smtpPassword.isEmpty ? smtpPassword : password
        return [
            "email": user,
            "displayName": displayName.trimmingCharacters(in: .whitespaces).isEmpty ? user : displayName.trimmingCharacters(in: .whitespaces),
            "color": color,
            "provider": preset?.id ?? "custom",
            "syncDays": syncDays,
            "imap": i.json,
            "smtp": s.json,
        ]
    }

    private func runTest() async {
        step = .test
        testing = true; result = nil; testError = nil; saveError = nil
        defer { testing = false }
        let p = payload()
        do { result = try await model.api.testConnection(["imap": p["imap"]!, "smtp": p["smtp"]!]) } catch { testError = error.localizedDescription }
    }

    private func save() async {
        saving = true; saveError = nil
        defer { saving = false }
        do {
            let a = try await model.api.createAccount(payload())
            created = a
            step = .done
            model.reloadAccounts(); model.reloadFolders(); model.reloadStatuses()
        } catch { saveError = error.localizedDescription }
    }

    private func resetForAnother() {
        step = .provider; preset = nil; created = nil; result = nil; testError = nil
        email = ""; displayName = ""; password = ""; smtpPassword = ""; separateSmtp = false
        imap = EndpointDraft(); smtp = EndpointDraft(); hostsTouched = false; userTouched = (false, false)
        color = HexColorPicker.presets[(model.accounts.count + 1) % HexColorPicker.presets.count]
    }
}

/// Provider logo tile (web ProviderLogo).
struct ProviderTile: View {
    let preset: ProviderPreset
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            VStack(spacing: 10) {
                ProviderLogo(provider: preset.id, name: preset.name, size: 42)
                Text(preset.name).auraFont(12.5, .medium).foregroundStyle(.ink).multilineTextAlignment(.center).lineLimit(2)
            }
            .frame(maxWidth: .infinity).frame(height: 112)
            .background(hover ? Color.washHover : Color.wash, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.hairline))
            .shadow(color: .black.opacity(hover ? 0.12 : 0), radius: 12, y: 6)
            .offset(y: hover ? -2 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: hover)
    }
}

struct ProviderLogo: View {
    let provider: String
    var name: String? = nil
    var size: CGFloat = 40

    var body: some View {
        let styles: [String: ([String], String?, String?)] = [
            "gmail": (["ea4335", "c5221f"], "G", nil), "outlook": (["1a8cff", "0063b1"], "O", nil), "yahoo": (["7b2cf0", "5a00c7"], "Y!", nil),
            "icloud": (["5ac8fa", "1e7cf2"], nil, "cloud.fill"), "zoho": (["f0b429", "d9480f"], "Z", nil), "fastmail": (["3b82f6", "1d4ed8"], "F", nil),
            "gmx": (["2f5bd3", "1c3d8f"], "GMX", nil), "custom": (["9ca3af", "4b5563"], nil, "server.rack"),
        ]
        let s = styles[provider] ?? (["9ca3af", "4b5563"], (name ?? provider).prefix(1).uppercased(), nil)
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(LinearGradient(colors: s.0.map { Color(hex: $0) }, startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: size, height: size)
            .overlay {
                if let sym = s.2 { Image(systemName: sym).font(.system(size: size * 0.46, weight: .semibold)).foregroundStyle(.white) }
                else { Text(s.1 ?? "").font(.system(size: (s.1?.count ?? 1) > 2 ? size * 0.28 : size * 0.42, weight: .bold)).foregroundStyle(.white) }
            }
            .shadow(color: .black.opacity(0.18), radius: 3, y: 2)
    }
}
