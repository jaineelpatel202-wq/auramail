package com.auramail.app.data

import android.net.Uri
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/* Phase 3: Ask AI, contacts, notifications centre, status. */

private fun enc(id: String) = Uri.encode(id)

suspend fun Api.askConversations(): List<AskConversation> = get("/ai/conversations")
suspend fun Api.askConversation(id: String): AskConversation = get("/ai/conversations/${enc(id)}")
suspend fun Api.deleteAskConversation(id: String): OkResult = delete("/ai/conversations/${enc(id)}")
suspend fun Api.ask(question: String, conversationId: String?, accountId: String?): AskResponse = send("POST", "/ai/ask", buildJsonObject {
    put("question", question)
    put("conversationId", jsonNullable(conversationId))
    put("accountId", jsonNullable(accountId))
})

suspend fun Api.contacts(q: String?, domain: String?, tld: String?, favorite: Boolean, sort: String): ContactsResponse =
    get("/contacts", mapOf("q" to q, "domain" to domain, "tld" to tld, "favorite" to if (favorite) true else null, "sort" to sort, "limit" to 1000))
suspend fun Api.createContact(email: String, name: String, notes: String): Contact = send("POST", "/contacts", buildJsonObject {
    put("email", email); if (name.isNotBlank()) put("name", name); if (notes.isNotBlank()) put("notes", notes)
})
suspend fun Api.patchContact(id: String, body: JsonObject): Contact = send("PATCH", "/contacts/${enc(id)}", body)
suspend fun Api.deleteContact(id: String): OkResult = delete("/contacts/${enc(id)}")

suspend fun Api.markNotificationRead(id: String): OkResult = post("/notifications/${enc(id)}/read")
suspend fun Api.markAllNotificationsRead(): OkResult = post("/notifications/read-all")
suspend fun Api.clearNotifications(): OkResult = delete("/notifications")

suspend fun Api.checkStatus(accountId: String): AccountStatus = post("/status/${enc(accountId)}/check")
