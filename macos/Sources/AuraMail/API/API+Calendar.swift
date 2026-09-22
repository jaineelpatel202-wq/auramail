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

extension APIClient {
    func createMeeting(_ input: MeetingInput) async throws -> MeetingResponse { try await call("POST", "/calendar/meetings", json: input.json) }
    func meetings(limit: Int = 25) async throws -> [Meeting] { try await get("/calendar/meetings", ["limit": String(limit)]) }
    func meeting(_ id: String) async throws -> Meeting { try await get("/calendar/meetings/\(seg(id))") }
    func cancelMeeting(_ id: String) async throws -> MeetingResponse { try await call("POST", "/calendar/meetings/\(seg(id))/cancel") }
}
