import Foundation

/**
 The mail engine, running on this Mac as a child of the app.

 AuraMail used to talk to a server somebody had to host. It now starts that same engine here, on a loopback
 socket nothing else can reach, and the engine opens the IMAP and SMTP connections to Gmail, NHSmail and the
 rest itself. The mail goes from the provider to this machine and nowhere else.

 The engine hands over a session on its first line of output, so the app opens into the mailbox rather than
 asking someone to sign in to their own mail on a Mac they have already unlocked.

 When there is no bundled engine — a development build run from Xcode — this does nothing and the app falls back
 to whatever server address is configured, so the old path keeps working while this one is being built.
 */
@MainActor
@Observable
final class Sidecar {
    enum State: Equatable {
        case notBundled
        case starting
        case running(port: Int)
        case failed(String)
    }

    private(set) var state: State = .notBundled
    /// The session the engine issued at launch, for APIClient to use instead of a stored token.
    private(set) var token: String?

    private var process: Process?
    private var restarts = 0
    private var stopping = false

    /// Where the mail lives now: this Mac, under the app's own Application Support directory.
    static var dataDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("AuraMail/engine", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        return dir
    }

    private var bundled: (node: URL, script: URL)? {
        guard let res = Bundle.main.resourceURL else { return nil }
        let node = res.appendingPathComponent("engine/node")
        let script = res.appendingPathComponent("engine/sidecar.mjs")
        let fm = FileManager.default
        guard fm.isExecutableFile(atPath: node.path), fm.fileExists(atPath: script.path) else { return nil }
        return (node, script)
    }

    func start() {
        guard process == nil, let bundled else {
            if bundled == nil { state = .notBundled }
            return
        }
        stopping = false
        state = .starting

        let p = Process()
        p.executableURL = bundled.node
        p.arguments = [bundled.script.path]
        var env = ProcessInfo.processInfo.environment
        env["AURAMAIL_LOCAL"] = "1"
        env["AURAMAIL_DATA_DIR"] = Self.dataDirectory.path
        env["NODE_ENV"] = "production"
        // Loopback only, so a cookie without the Secure flag is correct here — there is no network to intercept.
        env["AURAMAIL_INSECURE_COOKIES"] = "1"
        // The engine talks to 127.0.0.1 only for its own HTTP; IMAP and SMTP go wherever the account says.
        env["AURAMAIL_ALLOW_PRIVATE_HOSTS"] = "1"
        p.environment = env

        let out = Pipe()
        p.standardOutput = out
        p.standardError = out
        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            guard !chunk.isEmpty, let text = String(data: chunk, encoding: .utf8) else { return }
            Task { @MainActor in self?.read(text) }
        }

        p.terminationHandler = { [weak self] proc in
            Task { @MainActor in self?.died(status: proc.terminationStatus) }
        }

        do {
            try p.run()
            process = p
            /*
             * Die with the app, including when the app does not get to say goodbye.
             *
             * terminationHandler covers a clean quit. A crash, a force-quit, or a debugger stop does not run
             * any of our code at all — and an orphaned engine goes on holding IMAP connections to the account
             * and the port the next launch needs. Asking the kernel to send SIGTERM when the parent dies is the
             * only version of this that survives the app not being asked.
             */
            Self.dieWithParent(pid: p.processIdentifier)
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    /// Stop it with the app, rather than leaving an engine holding IMAP connections after the window closes.
    func stop() {
        stopping = true
        process?.terminate()
        process = nil
    }

    /// Ask the kernel to kill the child if this process goes away without stopping it.
    private static func dieWithParent(pid: pid_t) {
        let parent = ProcessInfo.processInfo.processIdentifier
        let watchdog = Process()
        watchdog.executableURL = URL(fileURLWithPath: "/bin/sh")
        watchdog.arguments = [
            "-c",
            // Poll rather than wait: the engine is not this shell's child, so it cannot be waited on. A second
            // of delay after a crash costs nothing and the loop is two processes doing nothing in between.
            "while kill -0 \(parent) 2>/dev/null; do sleep 1; done; kill \(pid) 2>/dev/null",
        ]
        try? watchdog.run()
    }

    private func read(_ text: String) {
        for line in text.split(separator: "\n", omittingEmptySubsequences: true) {
            Log.engine(String(line))
            if let range = line.range(of: "local-session ") {
                let json = String(line[range.upperBound...])
                if let data = json.data(using: .utf8),
                   let session = try? JSONDecoder().decode(LocalSession.self, from: data) {
                    token = session.token
                    restarts = 0
                }
            } else if line.contains("API listening on"), let port = Self.port(in: String(line)) {
                state = .running(port: port)
            }
        }
    }

    private static func port(in line: String) -> Int? {
        guard let colon = line.range(of: "127.0.0.1:", options: .backwards) else { return nil }
        return Int(line[colon.upperBound...].prefix { $0.isNumber })
    }

    private func died(status: Int32) {
        process = nil
        token = nil
        guard !stopping else { return }
        /*
         * It stopped on its own. Start it again, backing off, and give up after a few goes.
         *
         * A mail client whose engine dies once at three in the morning and never comes back is one you find out
         * about by missing something. Restarting forever is not better: an engine that cannot start — a corrupt
         * database, a port already taken — would spin, and the person needs to be told rather than have it
         * hidden by a loop.
         */
        restarts += 1
        guard restarts <= 5 else {
            state = .failed("The mail engine stopped \(restarts) times and is not restarting. Quit and reopen AuraMail.")
            return
        }
        let delay = Double(min(restarts * restarts, 16))
        state = .starting
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(delay))
            if !stopping { start() }
        }
    }

    private struct LocalSession: Decodable {
        let token: String
        let userId: String
        let email: String
    }
}

/// The engine's output, kept where a person can read it when something has gone wrong.
enum Log {
    private static let file: URL = {
        let dir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Logs/AuraMail", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("engine.log")
    }()

    static func engine(_ line: String) {
        guard let data = (line + "\n").data(using: .utf8) else { return }
        if let handle = try? FileHandle(forWritingTo: file) {
            defer { try? handle.close() }
            try? handle.seekToEnd()
            try? handle.write(contentsOf: data)
        } else {
            try? data.write(to: file)
        }
    }
}
