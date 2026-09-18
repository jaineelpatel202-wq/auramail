import SwiftUI
import WebKit

private struct OAuthMeta { let name: String; let tagline: String; let console: String; let consoleURL: String; let steps: [String] }

private let oauthMeta: [String: OAuthMeta] = [
    "google": OAuthMeta(name: "Google", tagline: "Google Calendar events and Google Drive files", console: "Google Cloud Console",
                        consoleURL: "https://console.cloud.google.com/apis/credentials", steps: [
                            "Create a project in Google Cloud Console and enable the Google Calendar API and Google Drive API.",
                            "Configure the OAuth consent screen (External or Internal).",
                            "Create an OAuth client ID of type “Web application”.",
                            "Add the redirect URI below as an authorized redirect URI, then paste the client ID and secret here.",
                        ]),
    "microsoft": OAuthMeta(name: "Microsoft", tagline: "Outlook calendar events and OneDrive files", console: "Microsoft Entra admin center",
                           consoleURL: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade", steps: [
                               "In Microsoft Entra, open App registrations → New registration.",
                               "Choose “Web” as the platform and add the redirect URI below.",
                               "Under API permissions add Calendars.ReadWrite, Files.ReadWrite and offline_access (Microsoft Graph, delegated).",
                               "Create a client secret under Certificates & secrets, then paste the Application (client) ID and secret here.",
                           ]),
]

struct IntegrationsSettings: View {
    @Environment(AppModel.self) private var model
    @State private var state: IntegrationsState?
    @State private var loadError: String?
    @State private var connecting: ConnectRequest?

    struct ConnectRequest: Identifiable { let id: String }

    var body: some View {
        SectionPage(section: .integrations) {
            Callout(symbol: "calendar.badge.plus", title: "Works without connecting") {
                Text("“Add to Google Calendar” and .ics links on emails always work. Connect an account to create events directly and attach or save files to your cloud storage.")
            }
            if let loadError {
                SettingsCard { ErrorState(title: "Couldn’t load integrations", message: loadError) { Task { await load() } } }
            } else if let state {
                VStack(spacing: 14) {
                    OAuthCard(provider: "google", state: state.google, connect: { connecting = ConnectRequest(id: "google") }, changed: { await load() })
                    OAuthCard(provider: "microsoft", state: state.microsoft, connect: { connecting = ConnectRequest(id: "microsoft") }, changed: { await load() })
                    DropboxCard(state: state.dropbox) { await load() }
                }
            } else {
                LoadingRows(rows: 3)
            }
        }
        .sheet(item: $connecting) { req in
            OAuthConnectSheet(provider: req.id) { status, message in
                connecting = nil
                let name = oauthMeta[req.id]?.name ?? req.id
                if status == "connected" { model.notify("\(name) connected") }
                else if status != nil { model.notify("Couldn’t connect \(name)" + (message.map { ": \($0)" } ?? "")) }
                Task { await load() }
            }
        }
        .task { await load() }
    }

    private func load() async {
        do { state = try await model.api.integrations(); loadError = nil } catch { loadError = error.localizedDescription }
    }
}

/* ───────── Card chrome ───────── */

private struct IntegrationCard<Content: View>: View {
    let provider: String
    let title: String
    let tagline: String
    let connected: Bool
    var configured = true
    @ViewBuilder var content: Content

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                IntegrationLogo(provider: provider)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).auraFont(15, .semibold).foregroundStyle(.ink)
                    Text(tagline).auraFont(12.5).foregroundStyle(.ink2)
                }
                Spacer()
                if connected { Pill(text: "Connected", tone: .success, symbol: "checkmark") }
                else if !configured { Pill(text: "Needs setup", tone: .warning) }
                else { Pill(text: "Not connected") }
            }
            .padding(16)
            Rectangle().fill(Color.hairline).frame(height: 1)
            content.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
        .card(16)
    }
}

struct IntegrationLogo: View {
    let provider: String
    var body: some View {
        Group {
            switch provider {
            case "microsoft":
                Grid(horizontalSpacing: 3, verticalSpacing: 3) {
                    GridRow { Color(hex: "f25022"); Color(hex: "7fba00") }
                    GridRow { Color(hex: "00a4ef"); Color(hex: "ffb900") }
                }
                .padding(10)
                .background(Color.white)
            case "google":
                ZStack {
                    Color.white
                    Text("G").font(.system(size: 22, weight: .bold, design: .rounded))
                        .foregroundStyle(AngularGradient(colors: [Color(hex: "EA4335"), Color(hex: "FBBC05"), Color(hex: "34A853"), Color(hex: "4285F4"), Color(hex: "EA4335")], center: .center))
                }
            default:
                ZStack {
                    Color(hex: "0061fe")
                    Image(systemName: "shippingbox.fill").font(.system(size: 20, weight: .semibold)).foregroundStyle(.white)
                }
            }
        }
        .frame(width: 44, height: 44)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.black.opacity(0.08)))
        .shadow(color: .black.opacity(0.15), radius: 3, y: 2)
    }
}

/* ───────── Google / Microsoft ───────── */

private struct OAuthCard: View {
    @Environment(AppModel.self) private var model
    let provider: String
    let state: IntegrationsState.OAuth
    let connect: () -> Void
    let changed: () async -> Void
    @State private var showConfig = false
    @State private var busy = false
    @State private var confirm: ConfirmRequest?

    var body: some View {
        let meta = oauthMeta[provider]!
        let isAdmin = model.user?.isAdmin == true
        IntegrationCard(provider: provider, title: meta.name, tagline: meta.tagline, connected: state.connected, configured: state.configured) {
            VStack(alignment: .leading, spacing: 14) {
                if state.connected {
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 8) {
                            (Text("Connected as ") + Text(state.email ?? "your account").bold()).auraFont(13.5).foregroundStyle(.ink)
                            if let scopes = state.scopes, !scopes.isEmpty {
                                HStack(spacing: 5) { ForEach(Array(Set(scopes.map(friendlyScope))).sorted(), id: \.self) { Pill(text: $0) } }
                            }
                        }
                        Spacer()
                        AsyncButton(title: "Disconnect", symbol: "rectangle.portrait.and.arrow.right", size: .small, busy: busy) { askDisconnect(meta) }
                    }
                } else if state.configured {
                    HStack {
                        Text("You’ll approve access in a secure \(meta.name) sign-in window, then come straight back here.").auraFont(12.5).foregroundStyle(.ink2)
                        Spacer()
                        Button { connect() } label: { Label("Connect \(meta.name)", systemImage: "link") }.auraButton(.primary)
                    }
                } else if isAdmin {
                    OAuthConfigForm(provider: provider, existing: false) { await changed() }
                } else {
                    Text("\(meta.name) sign-in hasn’t been set up on this server yet. **Ask your administrator** to add an OAuth app under Calendar & cloud.")
                        .auraFont(12.5).foregroundStyle(.ink2)
                }

                if isAdmin && state.configured {
                    Rectangle().fill(Color.hairline).frame(height: 1)
                    Button { withAnimation { showConfig.toggle() } } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "chevron.right").auraFont(10, .bold).rotationEffect(.degrees(showConfig ? 90 : 0))
                            Text("OAuth app settings (administrator)")
                        }
                        .auraFont(12, .medium).foregroundStyle(.ink2)
                    }
                    .buttonStyle(.plain)
                    if showConfig { OAuthConfigForm(provider: provider, existing: true) { showConfig = false; await changed() } }
                }
            }
        }
        .confirmation($confirm)
    }

    private func friendlyScope(_ s: String) -> String {
        if s.contains("calendar") || s.lowercased().contains("calendars") { return "Calendar" }
        if s.contains("drive") { return "Drive files" }
        if s.lowercased().contains("files") { return "OneDrive files" }
        if s.contains("email") || s == "openid" || s == "profile" || s == "User.Read" { return "Email address" }
        return s.replacingOccurrences(of: #"^https?://[^/]+/(auth/)?"#, with: "", options: .regularExpression)
    }

    private func askDisconnect(_ meta: OAuthMeta) {
        confirm = ConfirmRequest(title: "Disconnect \(meta.name)?", message: "AuraMail forgets the access tokens. Events and files you already created stay in your account.",
                                 confirmLabel: "Disconnect", destructive: true) {
            busy = true
            Task {
                defer { busy = false }
                do { try await model.api.disconnect(provider); model.notify("\(meta.name) disconnected"); await changed() }
                catch { model.notify("Couldn’t disconnect \(meta.name)", error) }
            }
        }
    }
}

private struct OAuthConfigForm: View {
    @Environment(AppModel.self) private var model
    let provider: String
    let existing: Bool
    let saved: () async -> Void
    @State private var config: OAuthConfig?
    @State private var clientId = ""
    @State private var secret = ""
    @State private var tenant = ""
    @State private var saving = false
    @State private var error: String?
    @State private var confirm: ConfirmRequest?

    var body: some View {
        let meta = oauthMeta[provider]!
        VStack(alignment: .leading, spacing: 14) {
            if !existing {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Set up \(meta.name) sign-in for this server").auraFont(13, .semibold).foregroundStyle(.ink)
                    ForEach(Array(meta.steps.enumerated()), id: \.offset) { i, s in
                        HStack(alignment: .top, spacing: 6) { Text("\(i + 1).").monospacedDigit(); Text(s) }.auraFont(12.5).foregroundStyle(.ink2)
                    }
                    if let url = URL(string: meta.consoleURL) {
                        Link(destination: url) { Label("Open \(meta.console)", systemImage: "arrow.up.right.square") }.auraFont(12.5, .medium)
                    }
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.washActive, in: RoundedRectangle(cornerRadius: 12))
            }
            FormField(label: "Authorized redirect URI", hint: "Register this exact address with your OAuth app.") {
                CopyField(value: config?.redirectUri ?? "\(model.api.serverURL)/api/integrations/\(provider)/callback")
            }
            HStack(alignment: .top, spacing: 14) {
                FormField(label: provider == "microsoft" ? "Application (client) ID" : "Client ID") {
                    AuraField(placeholder: config?.clientId ?? (provider == "google" ? "1234-abc.apps.googleusercontent.com" : "00000000-0000-0000-0000-000000000000"), text: $clientId, mono: true)
                }
                FormField(label: "Client secret", hint: existing ? "Stored encrypted. Enter it again to update." : "Stored encrypted — never shown again.") {
                    AuraField(placeholder: "", text: $secret, secure: true)
                }
            }
            if provider == "microsoft" {
                FormField(label: "Tenant", hint: "Optional — “common” allows any Microsoft account.") {
                    AuraField(placeholder: config?.tenant ?? "common", text: $tenant, mono: true)
                }
            }
            if let error { Text(error).auraFont(12.5, .medium).foregroundStyle(.danger) }
            HStack {
                if existing { Button { askRemove(meta) } label: { Label("Remove OAuth app", systemImage: "bolt.slash") }.auraButton(.dangerGhost, .small) }
                Spacer()
                AsyncButton(title: existing ? "Update credentials" : "Save credentials", kind: .primary, size: .small, busy: saving) { await save(meta) }
            }
        }
        .confirmation($confirm)
        .task { config = try? await model.api.oauthConfig(provider) }
    }

    private func save(_ meta: OAuthMeta) async {
        let id = clientId.trimmingCharacters(in: .whitespaces).isEmpty ? (existing ? config?.clientId ?? "" : "") : clientId.trimmingCharacters(in: .whitespaces)
        if id.isEmpty || secret.trimmingCharacters(in: .whitespaces).isEmpty { error = "Enter both the client ID and the client secret"; return }
        saving = true; error = nil
        defer { saving = false }
        do {
            try await model.api.saveOAuthConfig(provider, clientId: id, clientSecret: secret.trimmingCharacters(in: .whitespaces),
                                                tenant: provider == "microsoft" ? tenant.trimmingCharacters(in: .whitespaces) : nil)
            secret = ""
            model.notify("\(meta.name) sign-in is ready — everyone on this server can now connect their account.")
            await saved()
        } catch { self.error = error.localizedDescription }
    }

    private func askRemove(_ meta: OAuthMeta) {
        confirm = ConfirmRequest(title: "Remove the \(meta.name) OAuth app?", message: "Users won’t be able to connect new accounts until it’s configured again.",
                                 confirmLabel: "Remove", destructive: true) {
            Task {
                do { try await model.api.deleteOAuthConfig(provider); model.notify("\(meta.name) OAuth app removed"); await saved() }
                catch { model.notify("Couldn’t remove the configuration", error) }
            }
        }
    }
}

/* ───────── Dropbox ───────── */

private struct DropboxCard: View {
    @Environment(AppModel.self) private var model
    let state: IntegrationsState.Dropbox
    let changed: () async -> Void
    @State private var token = ""
    @State private var busy = false
    @State private var error: String?
    @State private var confirm: ConfirmRequest?

    var body: some View {
        IntegrationCard(provider: "dropbox", title: "Dropbox", tagline: "Attach files from Dropbox and save attachments to it", connected: state.connected) {
            if state.connected {
                HStack {
                    (Text("Connected") + (state.email.map { Text(" as ") + Text($0).bold() } ?? Text(""))).auraFont(13.5).foregroundStyle(.ink)
                    Spacer()
                    AsyncButton(title: "Disconnect", symbol: "rectangle.portrait.and.arrow.right", size: .small, busy: busy) { askDisconnect() }
                }
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Create an app at [dropbox.com/developers](https://www.dropbox.com/developers/apps) with **files.content.read** and **files.content.write** permissions, then generate an access token and paste it below.")
                        .auraFont(12.5).foregroundStyle(.ink2).tint(Color.accentColor)
                    FormField(label: "Access token", error: error) {
                        HStack(spacing: 8) {
                            AuraField(placeholder: "sl.B…", text: $token, secure: true, onSubmit: { Task { await connect() } })
                            AsyncButton(title: "Connect", kind: .primary, busy: busy) { await connect() }
                        }
                    }
                }
            }
        }
        .confirmation($confirm)
    }

    private func connect() async {
        if token.trimmingCharacters(in: .whitespaces).isEmpty { error = "Paste your Dropbox access token"; return }
        busy = true; error = nil
        defer { busy = false }
        do { try await model.api.connectDropbox(token: token.trimmingCharacters(in: .whitespaces)); token = ""; model.notify("Dropbox connected"); await changed() }
        catch { self.error = error.localizedDescription }
    }

    private func askDisconnect() {
        confirm = ConfirmRequest(title: "Disconnect Dropbox?", message: "AuraMail forgets the access token.", confirmLabel: "Disconnect", destructive: true) {
            busy = true
            Task {
                defer { busy = false }
                do { try await model.api.disconnect("dropbox"); model.notify("Dropbox disconnected"); await changed() }
                catch { model.notify("Couldn’t disconnect Dropbox", error) }
            }
        }
    }
}

/* ───────── In-app OAuth sign-in ───────── */

/// Provider consent runs in a private, non-persistent web view that never receives the AuraMail session.
/// When the provider redirects to this server's callback, the web view stops and the app completes the callback itself
/// through the API client (session cookie attached, redirects refused), then reports the result.
struct OAuthConnectSheet: View {
    @Environment(AppModel.self) private var model
    let provider: String
    let finish: (_ status: String?, _ message: String?) -> Void
    @State private var start: URL?
    @State private var current: URL?
    @State private var loading = true
    @State private var completing = false

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                let secure = current?.scheme?.lowercased() == "https"
                Image(systemName: secure ? "lock.fill" : "lock.open.fill").auraFont(11, .semibold).foregroundStyle(secure ? Color.success : Color.warning)
                Text(current.map { "\($0.scheme ?? "")://\($0.host ?? "")" } ?? "Preparing sign-in…")
                    .auraFont(12.5, .medium).foregroundStyle(.ink).lineLimit(1).truncationMode(.middle)
                    .help(current?.absoluteString ?? "")
                    .textSelection(.enabled)
                if loading || completing { ProgressView().controlSize(.small) }
                Spacer()
                Button("Cancel") { finish(nil, nil) }.auraButton(.ghost, .small).keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            Rectangle().fill(Color.hairline).frame(height: 1)
            ZStack {
                if let start {
                    OAuthWebView(start: start, isCallback: { model.api.isOAuthCallback($0, provider: provider) }, current: $current, loading: $loading) { callback in
                        completing = true
                        Task {
                            do { let r = try await model.api.oauthFinish(callback); finish(r.status, r.message) }
                            catch { finish("error", error.localizedDescription) }
                        }
                    } failed: { finish("error", $0) }
                }
                if completing {
                    VStack(spacing: 10) { ProgressView(); Text("Finishing the connection…").auraFont(13, .medium) }
                        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.glassStrong)
                }
            }
        }
        .frame(width: 560, height: 700)
        .background(Color.glassStrong)
        .task {
            do { start = try await model.api.oauthStart(provider); current = start }
            catch { finish("error", error.localizedDescription) }
        }
    }
}

private struct OAuthWebView: NSViewRepresentable {
    let start: URL
    let isCallback: (URL) -> Bool
    @Binding var current: URL?
    @Binding var loading: Bool
    let callback: (URL) -> Void
    let failed: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()   // no cookies or storage survive the sheet
        let web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = context.coordinator   // no UI delegate: pop-up windows are refused
        web.load(URLRequest(url: start))
        return web
    }

    func updateNSView(_ nsView: WKWebView, context: Context) { context.coordinator.parent = self }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var parent: OAuthWebView
        private var done = false
        init(_ p: OAuthWebView) { parent = p }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let u = action.request.url else { return decisionHandler(.cancel) }
            if parent.isCallback(u) {
                decisionHandler(.cancel)
                if !done { done = true; parent.callback(u) }
                return
            }
            // Only encrypted pages (plus about:blank for provider frames) may load in the sign-in window.
            let scheme = u.scheme?.lowercased() ?? ""
            guard scheme == "https" || scheme == "about" else { return decisionHandler(.cancel) }
            if action.targetFrame?.isMainFrame != false { parent.current = u }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { parent.loading = true }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { parent.loading = false; parent.current = webView.url }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { parent.loading = false }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            parent.loading = false
            let e = error as NSError
            if e.code != NSURLErrorCancelled, e.code != 102 /* frame load interrupted by our policy */, !done { done = true; parent.failed(error.localizedDescription) }
        }
    }
}
