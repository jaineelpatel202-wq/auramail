package com.auramail.app.data

import android.net.Uri
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * The calendar: `GET /calendar/entries`, `GET /calendar/entries/{id}` and `POST /calendar/entries/{id}/rsvp`.
 * Mirrors client/src/features/calendar/CalendarPage.tsx. Meetings ("invite people by email") live in MeetingApi.kt.
 */

private fun id(value: String) = Uri.encode(value)

/**
 * Everything happening between [from] and [to] (epoch milliseconds). The server caps the window at 400 days, so ask
 * for the visible month ± a week. [accountId] limits the answer to one mailbox.
 */
suspend fun Api.calendarEntries(from: Long, to: Long, accountId: String? = null): List<CalendarEntry> =
    get("/calendar/entries", mapOf("from" to from, "to" to to, "accountId" to accountId))

suspend fun Api.calendarEntry(entryId: String): CalendarEntry = get("/calendar/entries/${id(entryId)}")

/**
 * Accept / decline / tentatively accept an invitation — the server emails the organiser an iCalendar REPLY and answers
 * with the updated entry. Only offered when [CalendarEntry.canRsvp] is true.
 */
suspend fun Api.rsvpToCalendarEntry(entryId: String, response: String): CalendarEntry =
    send("POST", "/calendar/entries/${id(entryId)}/rsvp", buildJsonObject { put("response", response) })
