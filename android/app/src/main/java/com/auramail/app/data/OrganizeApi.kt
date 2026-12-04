package com.auramail.app.data

import android.net.Uri
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.add
import okhttp3.Request

/*
 * Outlook-style organising (server: routes/organize.ts, mounted at /api/organize): pin, snooze, flag due dates,
 * ignore, sweep, block, unsubscribe, report phishing, read receipts, translate, .eml and To Do. Plus the
 * signature-phone endpoints of the contact book and "send now" for scheduled email.
 */

private fun enc(id: String) = Uri.encode(id)

@Serializable
data class MailTask(
    val id: String,
    val title: String = "",
    val notes: String = "",
    val dueAt: Long? = null,
    val done: Boolean = false,
    val doneAt: Long? = null,
    val important: Boolean = false,
    /** The email this task came from */
    val messageId: String? = null,
    val threadId: String? = null,
    val createdAt: Long = 0,
)

@Serializable
data class UnsubscribeResult(val method: String = "none", val url: String? = null)

@Serializable
data class TranslateResponse(val text: String = "", val language: String = "", val cached: Boolean = false)

@Serializable
data class AffectedResult(val affected: Int = 0, val entry: String? = null, val reported: Int = 0, val forwardedTo: String? = null)

/* ───────── Conversation state ───────── */

/**
 * Pin, snooze, ignore or set a flag due date on conversations. Only the keys given are changed;
 * pass [clearSnooze] / [clearDue] to remove a snooze or due date.
 */
suspend fun Api.patchThreadState(
    threadIds: List<String>,
    pinned: Boolean? = null,
    snoozedUntil: Long? = null,
    clearSnooze: Boolean = false,
    dueAt: Long? = null,
    clearDue: Boolean = false,
): JsonObject = send("POST", "/organize/threads/state", buildJsonObject {
    putJsonArray("threadIds") { threadIds.forEach { add(it) } }
    if (pinned != null) put("pinned", pinned)
    if (snoozedUntil != null) put("snoozedUntil", snoozedUntil) else if (clearSnooze) put("snoozedUntil", JsonNull)
    if (dueAt != null) put("dueAt", dueAt) else if (clearDue) put("dueAt", JsonNull)
})

suspend fun Api.ignoreConversation(threadId: String, ignore: Boolean): AffectedResult =
    send("POST", "/organize/threads/${enc(threadId)}/ignore", buildJsonObject { put("ignore", ignore) })

/** Sweep: archive or trash every email from this message's sender (optionally keep the newest, optionally always). */
suspend fun Api.sweep(messageId: String, action: String, keepLatest: Boolean, always: Boolean): AffectedResult =
    send("POST", "/organize/sweep", buildJsonObject {
        put("messageId", messageId); put("action", action); put("keepLatest", keepLatest); put("always", always)
    })

suspend fun Api.blockSender(messageId: String, domain: Boolean = false): AffectedResult =
    send("POST", "/organize/block", buildJsonObject { put("messageId", messageId); put("domain", domain) })

suspend fun Api.blockEntry(entry: String): AffectedResult =
    send("POST", "/organize/block", buildJsonObject { put("entry", entry) })

suspend fun Api.reportPhishing(messageIds: List<String>): AffectedResult =
    send("POST", "/organize/report-phishing", buildJsonObject { putJsonArray("messageIds") { messageIds.forEach { add(it) } } })

suspend fun Api.unsubscribe(messageId: String): UnsubscribeResult = post("/organize/messages/${enc(messageId)}/unsubscribe")

suspend fun Api.sendReadReceipt(messageId: String): JsonObject = post("/organize/messages/${enc(messageId)}/read-receipt")

suspend fun Api.translate(messageId: String, language: String): TranslateResponse =
    send("POST", "/organize/messages/${enc(messageId)}/translate", buildJsonObject { put("language", language) })

/** The original email (headers and all) as .eml text, kept in memory only. */
suspend fun Api.emlSource(messageId: String): String =
    execute(Request.Builder().url(url("/organize/messages/${enc(messageId)}/eml")).get().build())

/* ───────── To Do ───────── */

suspend fun Api.tasks(): List<MailTask> = get("/organize/tasks")

suspend fun Api.createTask(title: String, notes: String = "", dueAt: Long? = null, important: Boolean = false, messageId: String? = null, threadId: String? = null): MailTask =
    send("POST", "/organize/tasks", buildJsonObject {
        put("title", title.take(500))
        if (notes.isNotBlank()) put("notes", notes)
        if (dueAt != null) put("dueAt", dueAt)
        if (important) put("important", true)
        if (messageId != null) put("messageId", messageId)
        if (threadId != null) put("threadId", threadId)
    })

suspend fun Api.updateTask(id: String, patch: JsonObject): MailTask = send("PATCH", "/organize/tasks/${enc(id)}", patch)

suspend fun Api.deleteTask(id: String): OkResult = delete("/organize/tasks/${enc(id)}")

/* ───────── Scheduled send ───────── */

suspend fun Api.sendNow(outboxId: String): OutboxItem = post("/send/${enc(outboxId)}/send-now")

/* ───────── Phone numbers from signatures ───────── */

/** Phone numbers in the sender's signature of one received message (null for your own mail). */
suspend fun Api.signaturePhones(messageId: String): SignaturePhones? {
    val body = execute(Request.Builder().url(url("/contacts/signature", mapOf("messageId" to messageId))).get().build())
    if (body.isBlank() || body.trim() == "null") return null
    return AppJson.decodeFromString(SignaturePhones.serializer(), body)
}

/** Save a number to the sender's contact (created when there isn't one yet). */
suspend fun Api.addContactPhone(email: String, name: String?, number: String, type: String? = null): Contact =
    send("POST", "/contacts/phones", buildJsonObject {
        put("email", email); if (!name.isNullOrBlank()) put("name", name.take(200)); put("number", number)
        if (type != null) put("type", type)
    })

/** Look through mail already received for signature phone numbers. */
suspend fun Api.scanSignaturePhones(): JsonObject = post("/contacts/phones/scan")

/** Replaces a contact's phone list (PATCH /contacts/:id { phones }). */
suspend fun Api.setContactPhones(id: String, phones: List<ContactPhone>): Contact = send("PATCH", "/contacts/${enc(id)}", buildJsonObject {
    putJsonArray("phones") {
        phones.forEach { p -> add(buildJsonObject { put("number", p.number); put("type", p.type) }) }
    }
})

/* ───────── Council brokerage briefings (server: routes/brokerage.ts) ───────── */

@Serializable
data class BriefingCall(
    val n: Int = 1,
    val band: String = "",
    val window: String? = null,
    val visit: String? = null,
    val minutes: Int? = null,
    val carers: Int? = null,
    val days: List<String> = emptyList(),
)

@Serializable
data class Briefing(
    val reference: String? = null,
    val postcode: String? = null,
    val urgency: String? = null,
    val deadline: String? = null,
    val carerGender: String? = null,
    val calls: List<BriefingCall> = emptyList(),
    val sleepIn: Boolean = false,
    val liveIn: Boolean = false,
    val officer: String? = null,
    val warnings: List<String> = emptyList(),
)

@Serializable
data class BriefingResponse(val messageId: String = "", val isBriefing: Boolean = false, val briefing: Briefing? = null, val company: String? = null)

@Serializable
data class OfferHtml(val html: String = "")

suspend fun Api.briefing(messageId: String): BriefingResponse = get("/brokerage/${enc(messageId)}")

/** The offer reply, built on the server with the web app's template. [startDate] is yyyy-mm-dd. */
suspend fun Api.briefingOffer(messageId: String, startDate: String?, startVisit: String?, afterAssessment: Boolean): OfferHtml =
    send("POST", "/brokerage/${enc(messageId)}/offer", buildJsonObject {
        if (startDate != null) put("startDate", startDate) else put("startDate", JsonNull)
        if (startVisit != null) put("startVisit", startVisit) else put("startVisit", JsonNull)
        put("afterAssessment", afterAssessment)
    })
