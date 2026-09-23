import Foundation

// Meetings: invite people by email with an iCalendar REQUEST (server/src/routes/calendar.ts).

struct MeetingAttendee: Codable, Hashable {
    var email: String
    var name: String?
    var optional: Bool?
}

struct Meeting: Codable, Identifiable, Hashable {
    let id: String
    var accountId: String
    var uid: String
    var title: String
    var start: Double
    var end: Double
    var allDay: Bool
    var location: String?
    var description: String?
    var attendees: [MeetingAttendee]
    var organizer: Address
    /// "confirmed" | "cancelled"
    var status: String
    var sequence: Int
    var createdAt: Double
    var updatedAt: Double
    var isCancelled: Bool { status == "cancelled" }
}

struct MeetingResponse: Codable {
    var meeting: Meeting
    /// The invitation email queued to the attendees.
    var outboxId: String?
    var sendAt: Double?
    /// Set when it was also added to a connected calendar.
    var calendarLink: String?
    var calendarError: String?
}

/// What the meeting sheet sends. The server parses pasted attendee strings itself, so raw strings are fine.
struct MeetingInput {
    var accountId: String
    var title: String
    /// ISO 8601 instant
    var start: String
    var durationMinutes: Int
    var location: String?
    var description: String?
    var attendees: [String]
    var addToMyCalendar: Bool

    var json: [String: Any] {
        var d: [String: Any] = [
            "accountId": accountId,
            "title": title,
            "start": start,
            "durationMinutes": durationMinutes,
            "attendees": attendees,
            "addToMyCalendar": addToMyCalendar,
        ]
        if let location, !location.isEmpty { d["location"] = location }
        if let description, !description.isEmpty { d["description"] = description }
        return d
    }
}

/* ───────── The calendar: invitations that arrived by email + meetings organised here ───────── */

/// How this mailbox answered an invitation.
enum CalendarRsvp: String, Codable, CaseIterable, Hashable {
    case accepted, declined, tentative

    /// Badge wording, as on the web calendar.
    var badge: String {
        switch self {
        case .accepted: return "Going"
        case .declined: return "Not going"
        case .tentative: return "Maybe"
        }
    }
}

struct CalendarEntryAttendee: Codable, Hashable {
    var email: String
    var name: String?
    /// "accepted" | "declined" | "tentative" | "needs-action"
    var status: String?
    var display: String { name?.isEmpty == false ? name! : email }
}

/// One entry in the calendar: an invitation that arrived by email, or a meeting organised in AuraMail.
struct CalendarEntry: Codable, Identifiable, Hashable {
    let id: String
    /// "invite" | "meeting"
    var source: String
    var accountId: String
    /// iCalendar UID — stable across updates and cancellations
    var uid: String
    var title: String
    var start: Double
    var end: Double
    var allDay: Bool
    var location: String?
    var description: String?
    var organizer: Address
    var attendees: [CalendarEntryAttendee]
    /// "confirmed" | "cancelled"
    var status: String
    /// what this mailbox has answered, for invitations
    var rsvp: CalendarRsvp?
    /// the email the invitation arrived in
    var messageId: String?
    /// the invitation repeats; AuraMail shows the first occurrence
    var recurring: Bool
    var canRsvp: Bool

    var isCancelled: Bool { status == "cancelled" }
    /// A meeting you organised here, rather than an invitation someone sent you.
    var isMine: Bool { source == "meeting" }
    var name: String { title.isEmpty ? "(No title)" : title }
}

extension APIClient {
    func createMeeting(_ input: MeetingInput) async throws -> MeetingResponse { try await call("POST", "/calendar/meetings", json: input.json) }
    func meetings(limit: Int = 25) async throws -> [Meeting] { try await get("/calendar/meetings", ["limit": String(limit)]) }
    func meeting(_ id: String) async throws -> Meeting { try await get("/calendar/meetings/\(seg(id))") }
    func cancelMeeting(_ id: String) async throws -> MeetingResponse { try await call("POST", "/calendar/meetings/\(seg(id))/cancel") }

    /// Everything between two instants. The server caps the window at 400 days, so ask for the month on show ±7 days.
    func calendarEntries(from: Double, to: Double, accountId: String? = nil) async throws -> [CalendarEntry] {
        try await get("/calendar/entries", ["from": String(Int64(from.rounded())), "to": String(Int64(to.rounded())), "accountId": accountId])
    }

    func calendarEntry(_ id: String) async throws -> CalendarEntry { try await get("/calendar/entries/\(seg(id))") }

    /// Accept / decline / tentatively accept an invitation — the server emails the organiser an iCalendar REPLY.
    func rsvpCalendarEntry(_ id: String, _ response: CalendarRsvp) async throws -> CalendarEntry {
        try await call("POST", "/calendar/entries/\(seg(id))/rsvp", json: ["response": response.rawValue])
    }
}
