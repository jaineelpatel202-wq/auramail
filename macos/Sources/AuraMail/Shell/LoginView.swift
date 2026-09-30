import SwiftUI

/// Sign-in screen: a single glass card floating over the backdrop.
struct LoginView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var email = ""
    @State private var password = ""
    @State private var server = ""
    @State private var showServer = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        AuthScaffold(subtitle: "Sign in to your AuraMail server") {
            VStack(alignment: .leading, spacing: 14) {
                FormField(label: "Email") { AuraField(placeholder: "you@example.com", text: $email) }
                FormField(label: "Password") { AuraField(placeholder: "", text: $password, secure: true, onSubmit: submit) }
                if showServer {
                    FormField(label: "Server address", hint: "The web address of your AuraMail server.") {
                        AuraField(placeholder: "https://mail.example.com", text: $server, mono: true, onSubmit: submit)
                    }
                }
                if let error {
                    Label(error, systemImage: "exclamationmark.circle.fill").auraFont(12.5, .medium).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true)
                }
                AsyncButton(title: "Sign in", kind: .primary, size: .large, fullWidth: true, busy: busy) { submit() }
                    .keyboardShortcut(.defaultAction)
                    .padding(.top, 4)
                Button { withAnimation(t.spring) { showServer.toggle() } } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "server.rack")
                        Text(showServer ? "Hide server settings" : server.replacingOccurrences(of: "https://", with: ""))
                    }
                    .auraFont(12, .medium).foregroundStyle(t.accentText)
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity)
            }
        }
        .onAppear { server = model.api.serverURL }
    }

    private func submit() {
        guard !busy else { return }
        error = nil
        if let e = model.api.setServer(server) { error = e; return }
        server = model.api.serverURL
        busy = true
        Task {
            defer { busy = false }
            do {
                // A brand-new server has no users yet — go straight to first-run setup.
                if (try? await model.api.authState())?.setupRequired == true { model.phase = .setup; return }
                guard !email.isEmpty, !password.isEmpty else { error = "Enter your email and password"; return }
                try await model.login(email: email.trimmingCharacters(in: .whitespaces), password: password)
            } catch let e as URLError {
                error = e.code == .cannotFindHost ? "Can’t find the server. Check the address." : "The server isn’t responding."
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// First-run setup (POST /auth/setup): creates the administrator.
struct SetupView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var confirm = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let strength = PasswordStrength.check(password)
        let mismatch = !confirm.isEmpty && confirm != password
        let valid = !name.trimmingCharacters(in: .whitespaces).isEmpty && isValidEmail(email) && strength.problem == nil && !password.isEmpty && confirm == password
        AuthScaffold(subtitle: "Welcome! Create the administrator account for this server.") {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 8) {
                    Image(systemName: "server.rack").foregroundStyle(t.accentText)
                    Text(model.api.serverURL.replacingOccurrences(of: "https://", with: "")).lineLimit(1).truncationMode(.middle)
                }
                .auraFont(12, .medium).foregroundStyle(.ink2)
                .padding(.horizontal, 10).frame(height: 28).background(Color.washActive, in: Capsule())
                FormField(label: "Your name") { AuraField(placeholder: "Alex Morgan", text: $name) }
                FormField(label: "Email", hint: "You’ll sign in with this address.", error: !email.isEmpty && !isValidEmail(email) ? "That doesn’t look like an email address" : nil) {
                    AuraField(placeholder: "you@example.com", text: $email)
                }
                FormField(label: "Password") {
                    AuraField(placeholder: "", text: $password, secure: true)
                    StrengthMeter(password: password)
                }
                FormField(label: "Confirm password", error: mismatch ? "Passwords don’t match" : nil) {
                    AuraField(placeholder: "", text: $confirm, secure: true, invalid: mismatch, onSubmit: { if valid { submit() } })
                }
                if let error {
                    Label(error, systemImage: "exclamationmark.circle.fill").auraFont(12.5, .medium).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true)
                }
                AsyncButton(title: "Create account", kind: .primary, size: .large, fullWidth: true, busy: busy) { submit() }
                    .disabled(!valid)
                    .keyboardShortcut(.defaultAction)
                Button("Use a different server") { model.phase = .signedOut }
                    .buttonStyle(.plain).auraFont(12, .medium).foregroundStyle(t.accentText).frame(maxWidth: .infinity)
            }
        }
    }

    private func submit() {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await model.setup(name: name.trimmingCharacters(in: .whitespaces), email: email.trimmingCharacters(in: .whitespaces), password: password) }
            catch { self.error = error.localizedDescription }
        }
    }
}

/// Shared chrome for sign-in and setup.
struct AuthScaffold<Content: View>: View {
    let subtitle: String
    @ViewBuilder var content: Content

    var body: some View {
        ZStack {
            AuraBackdrop().ignoresSafeArea()
            ScrollView {
                VStack(spacing: 22) {
                    VStack(spacing: 12) {
                        AppIconView(size: 78).shadow(color: .black.opacity(0.18), radius: 16, y: 10)
                        Text("AuraMail").auraFont(30, .bold).foregroundStyle(.ink)
                        Text(subtitle).auraFont(14).foregroundStyle(.ink2).multilineTextAlignment(.center)
                    }
                    content
                        .padding(26)
                        .frame(width: 400)
                        .glass(24, strong: true, floating: true)
                    Label("Your mail lives on your server. A copy is kept on this Mac, encrypted, and removed when you sign out.", systemImage: "lock.fill")
                        .auraFont(12, .medium).foregroundStyle(.ink2)
                }
                .padding(40)
                .frame(maxWidth: .infinity, minHeight: 600)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(WindowChrome(hideTitle: true))
    }
}

/// The app's own mark, drawn to match the bundle icon (see scripts/make-icon.swift): an open envelope with the
/// letter standing out of it, on the indigo tile.
struct AppIconView: View {
    var size: CGFloat
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.2237, style: .continuous)
            .fill(LinearGradient(colors: [Color(hex: "342D85"), Color(hex: "6130DC"), Color(hex: "595AFA")], startPoint: .top, endPoint: .bottom))
            .frame(width: size, height: size)
            .overlay(alignment: .bottomLeading) {
                Circle().fill(RadialGradient(colors: [Color(hex: "4DF2DB").opacity(0.75), .clear], center: .center, startRadius: 0, endRadius: size * 0.5))
                    .frame(width: size, height: size).offset(x: -size * 0.28, y: size * 0.28)
            }
            .overlay(Image(systemName: "envelope.open.fill").font(.system(size: size * 0.44)).foregroundStyle(.white))
            .clipShape(RoundedRectangle(cornerRadius: size * 0.2237, style: .continuous))
            .shadow(color: .black.opacity(0.28), radius: size * 0.06, y: size * 0.03)
    }
}
