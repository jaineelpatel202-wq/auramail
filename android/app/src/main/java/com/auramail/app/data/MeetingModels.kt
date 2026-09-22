package com.auramail.app.data

import kotlinx.serialization.Serializable

/*
 * Meetings — "invite people by email". Mirrors MeetingAttendee / Meeting / MeetingResponse in shared/types.ts and the
 * routes in server/src/routes/calendar.ts. The server parses pasted address strings itself, so attendees can be sent
 * as raw strings.
 */

@Serializable
data class MeetingAttendee(
    val email: String,
    val name: String? = null,
    val optional: Boolean = false,
) {
    val display: String get() = name?.takeIf { it.isNotBlank() } ?: email
}

@Serializable
data class Meeting(
    val id: String,
    val accountId: String = "",
    val uid: String = "",
    val title: String = "",
    val start: Long = 0,
    val end: Long = 0,
    val allDay: Boolean = false,
    val location: String? = null,
    val description: String? = null,
    val attendees: List<MeetingAttendee> = emptyList(),
    val organizer: Address = Address(),
    /** "confirmed" | "cancelled" */
    val status: String = "confirmed",
    val sequence: Int = 0,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

@Serializable
data class MeetingResponse(
    val meeting: Meeting,
    /** The invitation email queued to the attendees. */
    val outboxId: String? = null,
    val sendAt: Long? = null,
    /** Set when it was also added to a connected calendar. */
    val calendarLink: String? = null,
    val calendarError: String? = null,
)
