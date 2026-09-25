import SwiftUI

/// The second step of signing in, for accounts protected by two-factor authentication.
///
/// The password has already been accepted at this point — the server is holding a half-finished session that
/// expires in ten minutes and grants nothing until a factor is confirmed. So this screen holds no password and
/// nothing worth stealing; abandoning it simply drops the pending session.
///
/// Authenticator codes and recovery codes both go to the same endpoint, because the server tells them apart by
/// their shape and the user should not have to declare which one they are typing. Passkeys are deliberately not
/// offered here: they would need a WebAuthn exchange the Mac app does not do yet, and an account with only a
/// passkey is told plainly to use the browser rather than being left at a box it cannot satisfy.
struct SecondFactorView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.aura) private var t
    @State private var code = ""
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focused: Bool

    /// Codes are six digits; recovery codes are longer and may carry a dash. Both are accepted.
    private var canSubmit: Bool { code.trimmingCharacters(in: .whitespaces).count >= 6 }

    private var hasAuthenticator: Bool { model.pendingFactors.contains("totp") }
    private var onlyPasskey: Bool { !model.pendingFactors.isEmpty && !hasAuthenticator }

    var body: some View {
        AuthScaffold(subtitle: "One more step") {
            VStack(alignment: .leading, spacing: 14) {
                if model.pendingEnrol {
                    // The server insists on a factor this account has not set up. Nothing here can create one.
                    notice(
                        icon: "exclamationmark.shield.fill",
                        title: "This account needs two-factor set up first",
                        body: "Sign in from AuraMail in your browser to add an authenticator app or a passkey. Once it is set up you can sign in here."
                    )
                    Button("Back to sign in") { model.cancelSecondFactor() }
                        .buttonStyle(.plain).auraFont(12.5, .medium).foregroundStyle(t.accentText).frame(maxWidth: .infinity)
                } else if onlyPasskey {
                    notice(
                        icon: "person.badge.key.fill",
                        title: "This account signs in with a passkey",
                        body: "The Mac app can’t use passkeys yet. Sign in from AuraMail in your browser, or add an authenticator app there and use its code here."
                    )
                    Button("Back to sign in") { model.cancelSecondFactor() }
                        .buttonStyle(.plain).auraFont(12.5, .medium).foregroundStyle(t.accentText).frame(maxWidth: .infinity)
                } else {
                    FormField(label: "Authentication code", hint: "The six-digit code from your authenticator app, or one of your recovery codes.") {
                        AuraField(placeholder: "000000", text: $code, mono: true, onSubmit: submit)
                            .focused($focused)
                    }
                    if let error {
                        Label(error, systemImage: "exclamationmark.circle.fill")
                            .auraFont(12.5, .medium).foregroundStyle(.danger).fixedSize(horizontal: false, vertical: true)
                    }
                    AsyncButton(title: "Sign in", kind: .primary, size: .large, fullWidth: true, busy: busy) { submit() }
                        .keyboardShortcut(.defaultAction)
                        .disabled(!canSubmit)
                        .padding(.top, 4)
                    Button("Use a different account") { model.cancelSecondFactor() }
                        .buttonStyle(.plain).auraFont(12, .medium).foregroundStyle(t.accentText).frame(maxWidth: .infinity)
                }
            }
        }
        .onAppear { focused = true }
    }

    @ViewBuilder
    private func notice(icon: String, title: String, body: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(title, systemImage: icon).auraFont(13.5, .semibold).foregroundStyle(.ink)
            Text(body).auraFont(12.5).foregroundStyle(.ink2).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func submit() {
        guard !busy, canSubmit else { return }
        error = nil
        busy = true
        Task {
            defer { busy = false }
            do {
                // Recovery codes are spent when used, so say how many are left rather than letting someone
                // discover on their last one that there are none.
                if let left = try await model.submitSecondFactor(code: code.trimmingCharacters(in: .whitespaces)), left <= 3 {
                    model.show(left == 0
                        ? "That was your last recovery code. Generate new ones in Settings."
                        : "\(left) recovery code\(left == 1 ? "" : "s") left.")
                }
            } catch let e as APIError {
                error = e.message
                code = ""
                focused = true
            } catch {
                self.error = "Couldn’t reach the server."
            }
        }
    }
}
