import Foundation

// Weekly dashboard (server/src/routes/dashboard.ts, shared DashboardOverview).

struct DashboardOverview: Codable, Equatable {
    struct Range: Codable, Equatable { var start: Double; var end: Double; var label: String }
    struct Totals: Codable, Equatable { var received: Int; var sent: Int; var unread: Int; var spam: Int; var withAttachments: Int; var followUps: Int; var accounts: Int }
    struct Previous: Codable, Equatable { var received: Int; var sent: Int }
    struct Day: Codable, Equatable, Identifiable { var date: String; var received: Int; var sent: Int; var id: String { date } }
    struct Sender: Codable, Equatable, Identifiable { var address: String; var name: String; var domain: String; var count: Int; var lastDate: Double; var accountIds: [String]; var id: String { address } }
    struct DomainCount: Codable, Equatable, Identifiable { var domain: String; var count: Int; var id: String { domain } }
    struct AccountRow: Codable, Equatable, Identifiable { var accountId: String; var email: String; var displayName: String; var color: String; var received: Int; var sent: Int; var unread: Int; var id: String { accountId } }
    struct CategoryCount: Codable, Equatable, Identifiable { var category: String; var count: Int; var id: String { category } }
    struct SenderDays: Codable, Equatable, Identifiable { var address: String; var name: String; var counts: [Int]; var id: String { address } }

    var range: Range
    var totals: Totals
    var previousTotals: Previous
    var byDay: [Day]
    var bySender: [Sender]
    var byDomain: [DomainCount]
    var byAccount: [AccountRow]
    var byCategory: [CategoryCount]
    var senderByDay: [SenderDays]
}

struct DashboardFilters: Equatable, Hashable {
    /// Monday of the week, YYYY-MM-DD (local calendar date)
    var week: String = DashboardWeek.current()
    var accountId: String?
    var category: String?
    var sender: String?
    var domain: String?

    var query: [String: String?] {
        ["weekStart": week, "tzOffset": String(DashboardWeek.tzOffset(week)), "accountId": accountId, "category": category, "sender": sender, "domain": domain]
    }
}

/// Weeks start on Monday; keys are local calendar dates (web weeks.ts).
enum DashboardWeek {
    static var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.firstWeekday = 2; c.timeZone = .current; return c }
    static let iso: DateFormatter = { let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f }()

    static func date(_ s: String) -> Date { iso.date(from: s) ?? Date() }
    static func current() -> String { iso.string(from: calendar.dateInterval(of: .weekOfYear, for: Date())?.start ?? Date()) }
    static func shift(_ week: String, _ delta: Int) -> String { iso.string(from: calendar.date(byAdding: .day, value: 7 * delta, to: date(week)) ?? Date()) }
    static func days(_ week: String) -> [Date] { (0..<7).compactMap { calendar.date(byAdding: .day, value: $0, to: date(week)) } }
    /// Minutes, same sign as JS Date#getTimezoneOffset (UTC − local), at the start of the week (DST-safe).
    static func tzOffset(_ week: String) -> Int { -TimeZone.current.secondsFromGMT(for: date(week)) / 60 }

    static func label(_ week: String) -> String {
        let s = date(week), e = calendar.date(byAdding: .day, value: 6, to: s) ?? s
        let f = DateFormatter()
        let sameYear = calendar.component(.year, from: s) == calendar.component(.year, from: e)
        let sameMonth = sameYear && calendar.component(.month, from: s) == calendar.component(.month, from: e)
        func fmt(_ d: Date, _ p: String) -> String { f.setLocalizedDateFormatFromTemplate(p); return f.string(from: d) }
        if !sameYear { return "\(fmt(s, "MMM d, yyyy")) – \(fmt(e, "MMM d, yyyy"))" }
        if !sameMonth { return "\(fmt(s, "MMM d")) – \(fmt(e, "MMM d, yyyy"))" }
        return "\(fmt(s, "MMM d")) – \(fmt(e, "d")), \(calendar.component(.year, from: e))"
    }
}

extension APIClient {
    func dashboard(_ f: DashboardFilters) async throws -> DashboardOverview { try await get("/dashboard/overview", f.query) }
}
