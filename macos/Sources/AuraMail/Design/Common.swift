import SwiftUI

/// Accent colour for a named palette entry (dynamic light/dark).
func accent(_ name: String?) -> Color { Accent.color(name) }

extension Color {
    init(hex: String) {
        var h = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
        let v = UInt64(h, radix: 16) ?? 0x3B82F6
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

private let avatarPalette = ["blue", "violet", "emerald", "orange", "rose", "teal", "indigo", "amber", "cyan", "pink"]

func initials(_ a: Address) -> String {
    let source = a.name.isEmpty ? String(a.address.split(separator: "@").first ?? "?") : a.name
    let parts = source.split(whereSeparator: { " ._-".contains($0) })
    if parts.count >= 2 { return "\(parts[0].prefix(1))\(parts[1].prefix(1))".uppercased() }
    return String(parts.first?.prefix(2) ?? "?").uppercased()
}

struct Avatar: View {
    let address: Address
    var size: CGFloat = 34
    var body: some View {
        let idx = abs(address.address.lowercased().unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) }) % avatarPalette.count
        let c = Accent.swatch(avatarPalette[idx])
        Circle().fill(LinearGradient(colors: [c.opacity(0.78), c], startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: size, height: size)
            .overlay(Circle().strokeBorder(.white.opacity(0.22), lineWidth: 0.5))
            .overlay(Text(initials(address)).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(.white))
    }
}

struct LabelChip: View {
    let name: String
    let color: String
    var body: some View {
        Text(name).auraFont(11, .semibold)
            .foregroundStyle(Accent.text(color))
            .lineLimit(1)
            .padding(.horizontal, 6).frame(height: 18)
            .background(Accent.soft(color), in: RoundedRectangle(cornerRadius: 5, style: .continuous))
    }
}

/*
 * Four formatters, made once.
 *
 * A DateFormatter is expensive to build — setting `dateFormat` parses the format string — and this made a fresh
 * one for every date it printed. Measured on this Mac: 121.7us a call against 12.8us when the formatter is
 * kept, nine and a half times. Every visible row in the list prints one, and the list is rebuilt on every
 * click and every keystroke in the search box, so it was a few milliseconds of nothing on each one.
 *
 * They are not Sendable and are used only from the main actor, which is where views are built.
 */
@MainActor private enum Formatters {
    static let timeOnly: DateFormatter = { let f = DateFormatter(); f.timeStyle = .short; f.dateStyle = .none; return f }()
    static let weekday: DateFormatter = { let f = DateFormatter(); f.dateFormat = "EEE"; return f }()
    static let dayMonth: DateFormatter = { let f = DateFormatter(); f.dateFormat = "MMM d"; return f }()
    static let withYear: DateFormatter = { let f = DateFormatter(); f.dateStyle = .medium; return f }()
    static let full: DateFormatter = { let f = DateFormatter(); f.dateFormat = "EEE, MMM d, yyyy 'at' h:mm a"; return f }()
}

@MainActor func shortDate(_ ms: Double) -> String {
    guard ms > 0 else { return "" }
    let d = Date(timeIntervalSince1970: ms / 1000)
    let cal = Calendar.current
    if cal.isDateInToday(d) { return Formatters.timeOnly.string(from: d) }
    if let days = cal.dateComponents([.day], from: d, to: Date()).day, days < 6, d < Date() { return Formatters.weekday.string(from: d) }
    if cal.component(.year, from: d) == cal.component(.year, from: Date()) { return Formatters.dayMonth.string(from: d) }
    return Formatters.withYear.string(from: d)
}

@MainActor func longDate(_ ms: Double) -> String {
    Formatters.full.string(from: Date(timeIntervalSince1970: ms / 1000))
}

func fileSize(_ bytes: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }

/// "Ana <ana@x.com>, bob@y.com" → addresses, plus tokens that aren't valid addresses.
func parseAddresses(_ input: String) -> ([Address], [String]) {
    var ok: [Address] = [], bad: [String] = []
    let email = try! NSRegularExpression(pattern: #"^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$"#)
    let named = try! NSRegularExpression(pattern: #"^"?([^"<]*)"?\s*<([^>]+)>$"#)
    // Commas, semicolons and new lines separate entries; so do plain spaces, unless the entry is a "Name <a@b.com>".
    var entries: [String] = []
    for chunk in input.split(whereSeparator: { ",;\n".contains($0) }) {
        let s = chunk.trimmingCharacters(in: .whitespaces)
        if s.isEmpty { continue }
        if s.contains("<") || s.contains(">") { entries.append(s) }
        else { entries.append(contentsOf: s.split(whereSeparator: { $0.isWhitespace }).map(String.init)) }
    }
    for raw in entries {
        var name = "", addr = raw
        let r = NSRange(raw.startIndex..., in: raw)
        if let m = named.firstMatch(in: raw, range: r) {
            name = String(raw[Range(m.range(at: 1), in: raw)!]).trimmingCharacters(in: .whitespaces)
            addr = String(raw[Range(m.range(at: 2), in: raw)!]).trimmingCharacters(in: .whitespaces)
        }
        if email.firstMatch(in: addr, range: NSRange(addr.startIndex..., in: addr)) != nil { ok.append(Address(name: name, address: addr)) } else { bad.append(raw) }
    }
    return (ok, bad)
}

func mailboxIcon(_ special: String?) -> String {
    switch special {
    case "inbox": return "tray"
    case "sent": return "paperplane"
    case "drafts": return "doc"
    case "trash": return "trash"
    case "junk": return "xmark.bin"
    case "archive": return "archivebox"
    case "flagged": return "star"
    case "all": return "tray.2"
    default: return "folder"
    }
}
