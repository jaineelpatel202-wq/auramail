package com.auramail.app.data

import android.net.Uri
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private fun enc(id: String) = Uri.encode(id)

/* ───────── Sign in to a mailbox with Google / Microsoft (no password) ───────── */

/** `POST /accounts/oauth/start` and `POST /accounts/{id}/reconnect` both answer with the provider's consent URL. */
@Serializable
data class MailboxSignInStart(val url: String, val email: String? = null)

suspend fun Api.startMailboxSignIn(provider: String): MailboxSignInStart =
    send("POST", "/accounts/oauth/start", buildJsonObject { put("provider", provider) })

suspend fun Api.startMailboxReconnect(accountId: String): MailboxSignInStart = post("/accounts/${enc(accountId)}/reconnect")

/* ───────── Meetings ───────── */

/**
 * `POST /calendar/meetings`. [attendees] may hold anything the server's address parser understands — commas,
 * semicolons, new lines, spaces and `Name <a@b.com>` — so pasted lists can be forwarded untouched.
 */
suspend fun Api.createMeeting(
    accountId: String,
    title: String,
    start: String,
    attendees: List<String>,
    durationMinutes: Int? = null,
    end: String? = null,
    allDay: Boolean = false,
    location: String? = null,
    description: String? = null,
    addToMyCalendar: Boolean = false,
): MeetingResponse = send(
    "POST", "/calendar/meetings",
    buildJsonObject {
        put("accountId", accountId)
        put("title", title)
        put("start", start)
        if (durationMinutes != null) put("durationMinutes", durationMinutes)
        if (end != null) put("end", end)
        if (allDay) put("allDay", true)
        if (!location.isNullOrBlank()) put("location", location)
        if (!description.isNullOrBlank()) put("description", description)
        put("attendees", JsonArray(attendees.map { JsonPrimitive(it) }))
        if (addToMyCalendar) put("addToMyCalendar", true)
    },
)

suspend fun Api.meetings(limit: Int = 50): List<Meeting> = get("/calendar/meetings", mapOf("limit" to limit))

suspend fun Api.meeting(id: String): Meeting = get("/calendar/meetings/${enc(id)}")

suspend fun Api.cancelMeeting(id: String): MeetingResponse = post("/calendar/meetings/${enc(id)}/cancel")
