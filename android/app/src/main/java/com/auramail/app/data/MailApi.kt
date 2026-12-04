package com.auramail.app.data

import android.net.Uri
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/* Phase 2 endpoints (drafts, outbox, AI in mail, calendar, cloud, contacts, diverts, notifications, FCM). */

private fun enc(id: String) = Uri.encode(id)

/* ───────── Drafts & outbox ───────── */

suspend fun Api.drafts(): List<Draft> = get("/drafts")
suspend fun Api.createDraft(accountId: String?, request: DraftRequest): Draft =
    send("POST", "/drafts", draftBody(accountId, request))
suspend fun Api.updateDraft(id: String, accountId: String?, request: DraftRequest): Draft =
    send("PUT", "/drafts/${enc(id)}", draftBody(accountId, request))
suspend fun Api.deleteDraft(id: String): OkResult = delete("/drafts/${enc(id)}")

private fun draftBody(accountId: String?, request: DraftRequest): JsonObject = buildJsonObject {
    put("accountId", jsonNullable(accountId))
    // The drafts API rejects an empty accountId — leave it out until an account exists.
    val req = AppJson.encodeToJsonElement(DraftRequest.serializer(), request) as JsonObject
    put("request", JsonObject(if (accountId == null) req - "accountId" else req))
}

suspend fun Api.outbox(): List<OutboxItem> = get("/send/outbox")
suspend fun Api.retrySend(id: String): OutboxItem = post("/send/${enc(id)}/retry")

/* ───────── AI in mail ───────── */

suspend fun Api.summarize(threadId: String?, messageId: String?): AISummary = send("POST", "/ai/summarize", buildJsonObject {
    if (threadId != null) put("threadId", threadId) else put("messageId", messageId ?: "")
})
suspend fun Api.suggestions(messageId: String): AISuggestionsResponse = send("POST", "/ai/suggestions", buildJsonObject { put("messageId", messageId) })
suspend fun Api.extractEvent(messageId: String): ExtractEventResponse = send("POST", "/ai/extract-event", buildJsonObject { put("messageId", messageId) })
suspend fun Api.aiDraft(body: JsonObject): AIDraftResponse = send("POST", "/ai/draft", body)
suspend fun Api.aiRewrite(text: String, action: String): AIRewriteResponse = send("POST", "/ai/rewrite", buildJsonObject {
    put("text", text); put("action", action); put("html", false)
})
suspend fun Api.writingCheck(text: String): List<WritingSuggestion> = send("POST", "/ai/writing-check", buildJsonObject { put("text", text) })

/* ───────── Calendar ───────── */

suspend fun Api.createCalendarEvent(provider: String, event: CalendarEventDraft): CreateCalendarEventResponse = send("POST", "/calendar/events", buildJsonObject {
    put("provider", provider)
    put("event", AppJson.encodeToJsonElement(CalendarEventDraft.serializer(), event))
    put("timeZone", java.util.TimeZone.getDefault().id)
})

/** The .ics text for an event (shared from memory; never written to the phone's storage). */
suspend fun Api.eventIcs(event: CalendarEventDraft): String {
    val body = buildJsonObject { put("event", AppJson.encodeToJsonElement(CalendarEventDraft.serializer(), event)) }
    return execute(Request.Builder().url(url("/calendar/ics")).post(AppJson.encodeToString(JsonObject.serializer(), body).toRequestBody(Api.JSON)).build())
}

/* ───────── Cloud & contacts ───────── */

suspend fun Api.cloudFiles(provider: String, q: String): List<CloudFile> = get("/cloud/files", mapOf("provider" to provider, "q" to q))
suspend fun Api.saveToCloud(provider: String, messageId: String, attachmentId: String): SaveToCloudResult = send("POST", "/cloud/save-attachment", buildJsonObject {
    put("provider", provider); put("messageId", messageId); put("attachmentId", attachmentId)
})
suspend fun Api.attachFromCloud(provider: String, fileId: String): UploadedFile = send("POST", "/cloud/attach", buildJsonObject { put("provider", provider); put("fileId", fileId) })
suspend fun Api.autocomplete(q: String): List<Contact> = get("/contacts/autocomplete", mapOf("q" to q, "limit" to 8))

/* ───────── Divert log ───────── */

suspend fun Api.diverts(limit: Int = 200): List<DivertLogEntry> = get("/filters/diverts", mapOf("limit" to limit))
suspend fun Api.clearDiverts(): ClearDivertsResult = delete("/filters/diverts")

/* ───────── Notifications & push ───────── */

suspend fun Api.notifications(): List<AppNotification> = get("/notifications")
suspend fun Api.fcmStatus(): FcmStatus = get("/push/fcm/status")

/** Firebase options for this app, from the google-services.json an admin uploaded (404 until then). */
suspend fun Api.fcmClient(packageName: String): FcmClientOptions = get("/push/fcm/client", mapOf("package" to packageName))
suspend fun Api.fcmRegister(token: String, name: String): OkResult = send("POST", "/push/fcm/register", buildJsonObject {
    put("token", token); put("platform", "android"); put("name", name.take(100))
})
suspend fun Api.fcmUnregister(token: String): OkResult = send("POST", "/push/fcm/unregister", buildJsonObject { put("token", token) })
suspend fun Api.fcmTest(): PushTestResult = post("/push/fcm/test")
suspend fun Api.fcmSaveConfig(serviceAccountJson: String): FcmStatus = send("PUT", "/push/fcm/config", buildJsonObject { put("serviceAccountJson", serviceAccountJson) })
suspend fun Api.fcmDeleteConfig(): OkResult = delete("/push/fcm/config")


suspend fun Api.cancelSendRequest(outboxId: String): CancelSendResponse = cancelSend(outboxId)
