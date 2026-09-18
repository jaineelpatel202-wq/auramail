import Foundation
import CoreServices

/// Marks files the app writes (attachments, exported keys) as downloaded from the internet, so Gatekeeper
/// checks them before anything runs — a mailed .command or zipped .app can't launch silently.
enum Quarantine {
    static func mark(_ url: URL) {
        var u = url
        var values = URLResourceValues()
        values.quarantineProperties = [
            kLSQuarantineAgentNameKey as String: "AuraMail",
            kLSQuarantineTypeKey as String: kLSQuarantineTypeWebDownload as String,
        ]
        try? u.setResourceValues(values)
    }

    /// Writes data and quarantines the file.
    static func write(_ data: Data, to url: URL, options: Data.WritingOptions = []) throws {
        try data.write(to: url, options: options)
        mark(url)
    }
}
