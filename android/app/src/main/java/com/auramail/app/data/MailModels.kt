package com.auramail.app.data

import kotlinx.serialization.Serializable

/* Phase 2 payloads: drafts, outbox, AI in mail, calendar, cloud, contacts, divert log, notifications, push. */

/** Partial<SendRequest> as stored in an AuraMail draft (every field optional). */
@Serializable
data class DraftRequest(
    val accountId: String? = null,
    val to: List<Address> = emptyList(),
    val cc: List<Address> = emptyList(),
    val bcc: List<Address> = emptyList(),
    val subject: String = "",
    val html: String = "",
    val text: String? = null,
    val mode: String = "new",
    val relatedMessageId: String? = null,
    val attachments: List<AttachmentRef> = emptyList(),
    val encrypt: Boolean? = null,
    val sign: Boolean? = null,
)

@Serializable
data class Draft(val id: String, val accountId: String? = null, val request: DraftRequest = DraftRequest(), val updatedAt: Long = 0)

@Serializable
data class OutboxItem(
    val id: String,
    val accountId: String = "",
    val status: String = "queued",
    val sendAt: Long = 0,
    val subject: String = "",
    val to: List<Address> = emptyList(),
    val error: String? = null,
    val createdAt: Long = 0,
    /** Scheduled for later by the user (not just the undo window) */
    val scheduled: Boolean = false,
)

@Serializable
data class AISummary(val summary: String = "", val keyPoints: List<String> = emptyList(), val actionItems: List<String> = emptyList(), val cached: Boolean = false)

@Serializable
data class ReplySuggestion(val id: String, val label: String = "", val text: String = "", val source: String = "quick")

@Serializable
data class AISuggestionsResponse(val suggestions: List<ReplySuggestion> = emptyList(), val cached: Boolean = false)

@Serializable
data class CalendarEventDraft(
    val title: String = "Event",
    val start: String = "",
    val end: String = "",
    val allDay: Boolean = false,
    val location: String? = null,
    val description: String? = null,
    val sourceMessageId: String? = null,
)

@Serializable
data class ExtractEventResponse(val event: CalendarEventDraft? = null)

@Serializable
data class CreateCalendarEventResponse(val created: Boolean = false, val htmlLink: String? = null, val templateUrl: String = "", val error: String? = null)

@Serializable
data class AIDraftResponse(val subject: String? = null, val html: String = "", val text: String = "", val provider: String = "", val cached: Boolean = false, val usedAttachments: List<String> = emptyList())

@Serializable
data class AIRewriteResponse(val text: String = "", val cached: Boolean = false)

@Serializable
data class WritingSuggestion(val id: String, val kind: String = "style", val message: String = "", val original: String = "", val replacement: String = "", val start: Int = 0, val end: Int = 0)

@Serializable
data class CloudFile(val id: String, val name: String = "", val size: Long = 0, val mimeType: String = "", val modifiedAt: Long = 0, val provider: String = "")

@Serializable
data class SaveToCloudResult(val ok: Boolean = false, val url: String? = null)

@Serializable
data class Contact(
    val id: String,
    val email: String,
    val name: String = "",
    val domain: String = "",
    val tld: String = "",
    val sentCount: Int = 0,
    val receivedCount: Int = 0,
    val firstSeenAt: Long = 0,
    val lastSeenAt: Long = 0,
    val isFavorite: Boolean = false,
    val accountIds: List<String> = emptyList(),
    val notes: String = "",
    val source: String = "auto",
    /** Phone numbers: found in the contact's email signatures, or added by hand */
    val phones: List<ContactPhone> = emptyList(),
)

@Serializable
data class ContactPhone(
    /** As written, e.g. "0116 454 1004" */
    val number: String,
    /** mobile | work | other */
    val type: String = "other",
    /** signature | manual */
    val source: String = "manual",
    val seenAt: Long = 0,
    /** Only in GET /contacts/signature: already on the sender's contact */
    val saved: Boolean = false,
)

/** Phone numbers in the sender's signature of one message (GET /contacts/signature). */
@Serializable
data class SignaturePhones(val email: String = "", val name: String = "", val contactId: String? = null, val phones: List<ContactPhone> = emptyList())

@Serializable
data class Facet(val domain: String? = null, val tld: String? = null, val count: Int = 0)

@Serializable
data class ContactsResponse(val contacts: List<Contact> = emptyList(), val domains: List<Facet> = emptyList(), val tlds: List<Facet> = emptyList(), val total: Int = 0)

@Serializable
data class AskReference(
    val messageId: String,
    val threadId: String,
    val accountId: String = "",
    val subject: String = "",
    val from: Address = Address(),
    val date: Long = 0,
    val snippet: String = "",
)

@Serializable
data class AskResponse(val answer: String = "", val references: List<AskReference> = emptyList(), val conversationId: String, val cached: Boolean = false, val provider: String = "")

@Serializable
data class AskMessage(val role: String, val content: String = "", val references: List<AskReference> = emptyList(), val createdAt: Long = 0)

@Serializable
data class AskConversation(val id: String, val title: String = "", val messages: List<AskMessage> = emptyList(), val updatedAt: Long = 0)

@Serializable
data class DivertLogEntry(
    val id: String,
    val filterId: String? = null,
    val filterName: String = "",
    val messageId: String? = null,
    val threadId: String? = null,
    val accountId: String = "",
    val from: Address = Address(),
    val subject: String = "",
    val forwardedTo: String = "",
    val status: String = "queued",
    val error: String? = null,
    val createdAt: Long = 0,
    val sentAt: Long? = null,
)

@Serializable
data class ClearDivertsResult(val ok: Boolean = false, val removed: Int = 0)

@Serializable
data class AppNotification(
    val id: String,
    val type: String = "new_mail",
    val title: String = "",
    val body: String = "",
    val messageId: String? = null,
    val threadId: String? = null,
    val accountId: String? = null,
    val event: CalendarEventDraft? = null,
    val isRead: Boolean = false,
    val createdAt: Long = 0,
)

@Serializable
data class FcmStatus(val configured: Boolean = false, val devices: Int = 0, val projectId: String? = null, val source: String? = null, val clientConfigured: Boolean = false)

@Serializable
data class FcmClientOptions(val projectId: String, val senderId: String, val appId: String, val apiKey: String)

@Serializable
data class PushTestResult(val ok: Boolean = false, val sent: Int = 0)
