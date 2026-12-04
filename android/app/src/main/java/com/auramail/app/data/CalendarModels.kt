package com.auramail.app.data

import kotlinx.serialization.Serializable

/*
 * The calendar — invitations that arrived as .ics attachments plus meetings organised in AuraMail. No calendar API is
 * involved: every entry comes from the user's own mail. Mirrors CalendarEntry / CalendarRsvp in shared/types.ts and the
 * `/calendar/entries` routes in server/src/routes/calendar.ts.
 */

@Serializable
data class CalendarAttendee(
    val email: String,
    val name: String? = null,
    /** "accepted" | "declined" | "tentative" | "needs-action" */
    val status: String? = null,
) {
    val display: String get() = name?.takeIf { it.isNotBlank() } ?: email
}

@Serializable
data class CalendarEntry(
    val id: String,
    /** "invite" (arrived by email) | "meeting" (organised in AuraMail) | "detected" (appointment found in an ordinary email) */
    val source: String = "invite",
    val accountId: String = "",
    /** iCalendar UID — stable across updates and cancellations. */
    val uid: String = "",
    val title: String = "",
    val start: Long = 0,
    val end: Long = 0,
    val allDay: Boolean = false,
    val location: String? = null,
    val description: String? = null,
    val organizer: Address = Address(),
    val attendees: List<CalendarAttendee> = emptyList(),
    /** "confirmed" | "cancelled" */
    val status: String = "confirmed",
    /** What this mailbox has answered, for invitations: "accepted" | "declined" | "tentative". */
    val rsvp: String? = null,
    /** The email the invitation arrived in. */
    val messageId: String? = null,
    /** The invitation repeats; AuraMail shows the first occurrence. */
    val recurring: Boolean = false,
    val canRsvp: Boolean = false,
    /** Alerts in minutes before the start, e.g. [1440, 60] — asked for in AuraMail's AI ("remind me twice, one day before"). */
    val reminders: List<Int> = emptyList(),
    /** Put in the calendar because the user asked AuraMail's AI to. */
    val addedByAi: Boolean = false,
) {
    val cancelled: Boolean get() = status == "cancelled"
    val organisedByMe: Boolean get() = source == "meeting"
}

/** The three answers `POST /calendar/entries/{id}/rsvp` accepts. */
object CalendarRsvp {
    const val ACCEPTED = "accepted"
    const val DECLINED = "declined"
    const val TENTATIVE = "tentative"
}
