import SwiftUI

struct LoginView: View {
    @Environment(AppModel.self) private var model
    @State private var email = ""
    @State private var password = ""
    @State private var server = ""
    @State private var showServer = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        ZStack {
            LinearGradient(colors: [accent(model.settings.appearance.accent).opacity(0.18), Color(nsColor: .windowBackgroundColor)],
                           startPoint: .top, endPoint: .bottom).ignoresSafeArea()
            VStack(spacing: 18) {
                AppIconView(size: 76)
                VStack(spacing: 4) {
                    Text("AuraMail").font(.system(size: 30, weight: .bold))
                    Text("Sign in to your AuraMail server").font(.title3).foregroundStyle(.secondary)
                }
                VStack(spacing: 12) {
                    TextField("Email", text: $email).textContentType(.username)
                    SecureField("Password", text: $password).textContentType(.password).onSubmit(submit)
                    if showServer {
                        TextField("Server address", text: $server)
                    }
                    if let error { Text(error).foregroundStyle(.red).font(.callout).frame(maxWidth: .infinity, alignment: .leading) }
                    Button(action: submit) {
                        Group { if busy { ProgressView().controlSize(.small) } else { Text("Sign in").fontWeight(.semibold) } }
                            .frame(maxWidth: .infinity).frame(height: 28)
                    }
                    .buttonStyle(.borderedProminent).controlSize(.large).keyboardShortcut(.defaultAction).disabled(busy)
                    Button(showServer ? "Hide server settings" : "Server: \(server.replacingOccurrences(of: "https://", with: ""))") { showServer.toggle() }
                        .buttonStyle(.link)
                }
                .textFieldStyle(.roundedBorder).controlSize(.large)
                .padding(24).frame(width: 380)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20))
                .shadow(color: .black.opacity(0.08), radius: 20, y: 8)
                Text("Your mail stays on your server. Nothing is stored on this Mac.").font(.footnote).foregroundStyle(.secondary)
            }
            .padding(40)
        }
        .onAppear { server = model.api.serverURL }
    }

    private func submit() {
        guard !busy else { return }
        error = nil
        if let e = model.api.setServer(server) { error = e; return }
        server = model.api.serverURL
        guard !email.isEmpty, !password.isEmpty else { error = "Enter your email and password"; return }
        busy = true
        Task {
            defer { busy = false }
            do { try await model.login(email: email.trimmingCharacters(in: .whitespaces), password: password) } catch let e as URLError {
                error = e.code == .cannotFindHost ? "Can't find the server. Check the address." : "The server isn't responding."
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

struct AppIconView: View {
    var size: CGFloat
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(LinearGradient(colors: [Color(hex: "6D5BF6"), Color(hex: "2F7BEA")], startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: size, height: size)
            .overlay(Image(systemName: "envelope.fill").font(.system(size: size * 0.42)).foregroundStyle(.white))
            .overlay(alignment: .topTrailing) {
                Image(systemName: "sparkle").font(.system(size: size * 0.2, weight: .bold)).foregroundStyle(.white).padding(size * 0.12)
            }
    }
}
