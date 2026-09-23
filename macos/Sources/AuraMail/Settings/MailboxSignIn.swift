import SwiftUI
import AppKit

/// "Continue with Google / Microsoft" — links a mailbox without a password (Gmail, Microsoft 365, NHSmail).
/// Web equivalents: lib/mailboxSignIn.ts + settings/components/MailboxSignIn.tsx.
///
/// Consent runs in the user's real browser (`NSWorkspace.shared.open`), not an embedded web view: Google refuses
/// OAuth from embedded views (`disallowed_useragent`), so Gmail would never sign in.
///
/// The provider sends the browser back to `/api/integrations/{provider}/callback`, which is behind `requireAuth`:
/// identifying the user from the OAuth state alone was an account-linking CSRF, so the browser must carry an AuraMail
/// session of its own or the callback answers 401. The sheet says so up front and offers to open the web app.
/// The callback then lands on `/mail?mailbox=…`, which the app can't observe, so when the user comes back it
/// re-reads `GET /accounts` and looks for what changed.

struct MailboxSignInRequest: Identifiable {
    /// "google" | "microsoft"
    let provider: String
    /// Set when signing in again for an existing mailbox (POST /accounts/:id/reconnect).
    var accountId: String?
    var id: String { "\(provider)-\(accountId ?? "new")" }
    var name: String { provider == "google" ? "Google" : "Microsoft" }
    var logo: String { provider == "google" ? "gmail" : "outlook" }
    var isReconnect: Bool { accountId != nil }
}

/// What a mailbox looked like when the browser opened, so a fresh grant can be spotted on the way back.
private struct MailboxSnapshot {
    var needsReconnect: Bool
    /// `oauthConnectedAt`, or 0 for a mailbox that doesn't sign in with OAuth.
    var connectedAt: Double

    init(_ a: Account) {
        needsReconnect = a.needsReconnect == true
        connectedAt = a.oauthConnectedAt ?? 0
    }
}

/// What re-reading the account list after the browser round-trip told us.
private enum SignInCheck {
    /// A mailbox was linked, or a broken one started working again.
    case changed(MailboxSignInResult)
    /// The account list looks exactly as it did before the browser opened.
    case noChange
    case failed(String)
}

/* ───────── Waiting for the browser ───────── */

/// Opens the provider's consent page in the browser and waits for the user to come back.
struct MailboxSignInWaitSheet: View {
    @Environment(AppModel.self) private var model
    let request: MailboxSignInRequest
    /// A linked/reconnected mailbox, or nil when the user gave up.
    let done: (MailboxSignInResult?) -> Void

    /// Every mailbox as it was when the browser opened — what "changed" is measured against.
    @State private var before: [String: MailboxSnapshot] = [:]
    @State private var opening = true
    @State private var checking = false
    @State private var openError: String?
    @State private var note: String?

    var body: some View {
        SheetScaffold(title: "Finish signing in to \(request.name)",
                      subtitle: "AuraMail never sees your password — \(request.name) grants it access to the mailbox instead.",
                      width: 520) {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 14) {
                    ProviderLogo(provider: request.logo, name: request.name, size: 40)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(opening ? "Opening your browser…" : "Your browser is showing the \(request.name) sign-in page")
                            .auraFont(13.5, .semibold).foregroundStyle(.ink)
                        Text("Approve access there, then switch back to AuraMail. This window checks for the mailbox as soon as you return.")
                            .auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.washActive, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

                Callout(symbol: "lock.shield", title: "Sign in to AuraMail in that browser first", tone: .accent) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("\(request.name) hands the mailbox back to your AuraMail server, and the server only accepts it from a browser that is already signed in to AuraMail. If the page says “Authentication required”, sign in there and start the \(request.name) sign-in again.")
                            .fixedSize(horizontal: false, vertical: true)
                        HStack(spacing: 8) {
                            CopyField(value: model.api.serverURL)
                            Button { openWebApp() } label: { Label("Open AuraMail", systemImage: "safari") }
                                .auraButton(.secondary, .small)
                        }
                    }
                }

                if let openError {
                    Callout(symbol: "exclamationmark.triangle.fill", title: "Couldn’t start the sign-in", tone: .danger) { Text(openError) }
                } else if let note {
                    Callout(symbol: "clock.arrow.circlepath", title: "Nothing has changed yet", tone: .warning) { Text(note) }
                }
            }
            .padding(.top, 2)
        } footer: {
            if checking { ProgressView().controlSize(.small) }
            Spacer()
            Button("Cancel") { done(nil) }.auraButton(.ghost).keyboardShortcut(.cancelAction)
            AsyncButton(title: "Open sign-in again", symbol: "arrow.clockwise", busy: opening) { await launch() }
            AsyncButton(title: "I’ve finished signing in", kind: .primary, busy: checking) { await check(automatic: false) }
                .keyboardShortcut(.defaultAction)
        }
        .task {
            // Measure against the server's view, not a possibly stale cached list.
            if let current = try? await model.api.accounts() { model.setAccounts(current) }
            before = Dictionary(uniqueKeysWithValues: model.accounts.map { ($0.id, MailboxSnapshot($0)) })
            await launch()
        }
        // Coming back from the browser is the signal that the round-trip is over.
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            guard !opening, openError == nil, !checking else { return }
            Task { await check(automatic: true) }
        }
    }

    /// Opens the AuraMail web app so the user can sign in there — the browser session the callback needs.
    private func openWebApp() {
        guard let url = URL(string: model.api.serverURL + "/mail") else { return }
        NSWorkspace.shared.open(url)
    }

    /// Fetches this flow's consent URL and hands it to the user's browser.
    private func launch() async {
        opening = true
        openError = nil
        note = nil
        defer { opening = false }
        do {
            let url: URL
            if let id = request.accountId { url = try await model.api.mailboxReconnectURL(accountId: id) }
            else { url = try await model.api.mailboxSignInURL(provider: request.provider) }
            if !NSWorkspace.shared.open(url) {
                openError = "AuraMail couldn’t open your browser. Check that a default browser is set, then try again."
            }
        } catch {
            openError = error.localizedDescription
        }
    }

    /// Re-reads the account list and reports what changed since the browser opened.
    private func check(automatic: Bool) async {
        guard !checking else { return }
        checking = true
        defer { checking = false }
        switch await compare() {
        case .changed(let result):
            done(result)
        case .failed(let message):
            if !automatic { note = message }
        case .noChange:
            // An automatic check fires whenever the app is re-activated, including a quick tab away — stay quiet.
            guard !automatic else { return }
            let what = request.isReconnect
                ? "AuraMail still can’t see a fresh \(request.name) sign-in for this mailbox."
                : "No new mailbox has arrived yet."
            note = what + " If your browser showed an “Authentication required” error, sign in to AuraMail there first, then try again."
        }
    }

    private func compare() async -> SignInCheck {
        let fresh: [Account]
        do { fresh = try await model.api.accounts() } catch { return .failed(error.localizedDescription) }
        model.setAccounts(fresh)

        if let id = request.accountId {
            guard let account = fresh.first(where: { $0.id == id }), let was = before[id] else { return .noChange }
            guard signedInAgain(account, was) else { return .noChange }
            return .changed(MailboxSignInResult(status: "reconnected", email: account.email))
        }
        if let added = fresh.first(where: { before[$0.id] == nil }) {
            return .changed(MailboxSignInResult(status: "connected", email: added.email))
        }
        // Signing in with an address that is already linked relinks it rather than adding a second mailbox.
        if let relinked = fresh.first(where: { a in before[a.id].map { signedInAgain(a, $0) } ?? false }) {
            return .changed(MailboxSignInResult(status: "reconnected", email: relinked.email))
        }
        return .noChange
    }

    /// True when a mailbox carries a grant it didn't have when the browser opened: a newer `oauthConnectedAt`
    /// (the server stamps one on every link and relink), or a "needs reconnect" flag that has cleared.
    private func signedInAgain(_ account: Account, _ was: MailboxSnapshot) -> Bool {
        if (account.oauthConnectedAt ?? 0) > was.connectedAt { return true }
        return was.needsReconnect && account.needsReconnect != true
    }
}

/// Reports the outcome, refreshes the rest of the app and forwards the linked address.
@MainActor
private func applyMailboxResult(_ result: MailboxSignInResult?, model: AppModel, onSignedIn: @escaping (String) -> Void) {
    guard let result else { return }   // cancelled
    let who = result.email ?? "Mailbox"
    model.notify(result.status == "reconnected" ? "\(who) reconnected" : "\(who) added")
    model.reloadFolders()
    model.reloadStatuses()
    if let email = result.email { onSignedIn(email) }
}

/* ───────── Entry points ───────── */

/// The pair of sign-in buttons shown above the provider grid in the add-account wizard.
struct MailboxSignInButtons: View {
    @Environment(AppModel.self) private var model
    var onSignedIn: (String) -> Void = { _ in }
    @State private var request: MailboxSignInRequest?

    var body: some View {
        HStack(spacing: 10) {
            button("google", "Gmail", "Google")
            button("microsoft", "Outlook", "Microsoft")
        }
        .sheet(item: $request) { req in
            MailboxSignInWaitSheet(request: req) { result in
                request = nil
                applyMailboxResult(result, model: model, onSignedIn: onSignedIn)
            }
        }
    }

    private func button(_ provider: String, _ logo: String, _ name: String) -> some View {
        Button { request = MailboxSignInRequest(provider: provider) } label: {
            HStack(spacing: 8) {
                ProviderLogo(provider: logo, name: name, size: 18)
                Text("Continue with \(name)")
            }
        }
        .auraButton(.secondary, .large, fullWidth: true)
        .disabled(request != nil)
    }
}

/// Shown on a linked mailbox whose Google/Microsoft access was revoked or expired (web ReconnectButton).
struct MailboxReconnectButton: View {
    @Environment(AppModel.self) private var model
    let account: Account
    var size: ButtonSize = .small
    @State private var request: MailboxSignInRequest?

    var body: some View {
        Group {
            if let provider = account.oauthProvider {
                Button { request = MailboxSignInRequest(provider: provider, accountId: account.id) } label: {
                    Label(account.needsReconnect == true ? "Reconnect" : "Sign in again", systemImage: "arrow.clockwise")
                }
                .auraButton(account.needsReconnect == true ? .primary : .secondary, size)
                .disabled(request != nil)
            }
        }
        .sheet(item: $request) { req in
            MailboxSignInWaitSheet(request: req) { result in
                request = nil
                applyMailboxResult(result, model: model, onSignedIn: { _ in })
            }
        }
    }
}
