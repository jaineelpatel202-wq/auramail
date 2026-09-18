package com.auramail.app.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/*
 * Mirrors shared/types.ts (only the fields the app uses). Unknown fields are ignored, so the server can grow freely.
 * Nothing here is ever written to disk — every object lives in memory for as long as a screen shows it.
 */

@Serializable
data class User(
    val id: String,
    val name: String = "",
    val email: String = "",
    val role: String = "user",
)

@Serializable
data class AuthState(val setupRequired: Boolean = false, val user: User? = null)

@Serializable
data class UserEnvelope(val user: User)

@Serializable
data class LoginRequest(val email: String, val password: String)

@Serializable
data class Appearance(
    val mode: String = "light",
    val accent: String = "blue",
)

@Serializable
data class Reading(
    val markAsReadOnOpen: Boolean = false,
    val markAsReadDelaySeconds: Int = 0,
    val blockRemoteImages: Boolean = true,
)

@Serializable
data class Sending(
    val undoSendSeconds: Int = 5,
    val defaultAccountId: String? = null,
    val defaultReply: String = "reply",
)

@Serializable
data class UserSettings(
    val appearance: Appearance = Appearance(),
    val reading: Reading = Reading(),
    val sending: Sending = Sending(),
)

@Serializable
data class Account(
    val id: String,
    val email: String,
    val displayName: String = "",
    val color: String = "#3B82F6",
    val provider: String = "",
    val sortOrder: Int = 0,
)

@Serializable
data class Folder(
    val id: String,
    val accountId: String,
    val name: String,
    val path: String = "",
    val parentId: String? = null,
    val depth: Int = 0,
    val specialUse: String? = null,
    val unreadCount: Int = 0,
    val totalCount: Int = 0,
    val selectable: Boolean = true,
)

@Serializable
data class Label(
    val id: String,
    val name: String,
    val color: String = "blue",
    val sortOrder: Int = 0,
    val unreadCount: Int = 0,
)

@Serializable
data class Address(val name: String = "", val address: String = "") {
    val display: String get() = name.ifBlank { address }
    val full: String get() = if (name.isBlank()) address else "$name <$address>"
}

@Serializable
data class AttachmentMeta(
    val id: String,
    val filename: String = "attachment",
    val contentType: String = "application/octet-stream",
    val size: Long = 0,
    val contentId: String? = null,
    val inline: Boolean = false,
)

@Serializable
data class MessageSummary(
    val id: String,
    val accountId: String,
    val folderId: String = "",
    val threadId: String,
    val subject: String = "",
    val from: Address = Address(),
    val to: List<Address> = emptyList(),
    val cc: List<Address> = emptyList(),
    val snippet: String = "",
    val date: Long = 0,
    val seen: Boolean = true,
    val flagged: Boolean = false,
    val isDraft: Boolean = false,
    val isOutgoing: Boolean = false,
    val isFollowUp: Boolean = false,
    val isSpam: Boolean = false,
    val category: String = "primary",
    val hasAttachments: Boolean = false,
    val attachments: List<AttachmentMeta> = emptyList(),
    val isEncrypted: Boolean = false,
    val labelIds: List<String> = emptyList(),
)

@Serializable
data class Security(val pgp: String = "none", val signatureValid: Boolean? = null, val signedBy: String? = null)

@Serializable
data class MessageDetail(
    val id: String,
    val accountId: String,
    val folderId: String = "",
    val threadId: String,
    val subject: String = "",
    val from: Address = Address(),
    val to: List<Address> = emptyList(),
    val cc: List<Address> = emptyList(),
    val bcc: List<Address> = emptyList(),
    val replyTo: List<Address> = emptyList(),
    val snippet: String = "",
    val date: Long = 0,
    val seen: Boolean = true,
    val flagged: Boolean = false,
    val isDraft: Boolean = false,
    val isOutgoing: Boolean = false,
    val hasAttachments: Boolean = false,
    val attachments: List<AttachmentMeta> = emptyList(),
    val labelIds: List<String> = emptyList(),
    val html: String? = null,
    val text: String? = null,
    val security: Security = Security(),
)

@Serializable
data class ThreadSummary(
    val threadId: String,
    val latest: MessageSummary,
    val messageCount: Int = 1,
    val unreadCount: Int = 0,
    val hasAttachments: Boolean = false,
    val flagged: Boolean = false,
    val participants: List<Address> = emptyList(),
    val isFollowUp: Boolean = false,
    val hasOutgoing: Boolean = false,
    val accountIds: List<String> = emptyList(),
    val lastDate: Long = 0,
    val labelIds: List<String> = emptyList(),
)

@Serializable
data class ThreadDetail(val threadId: String, val subject: String = "", val messages: List<MessageDetail> = emptyList())

@Serializable
data class Page<T>(val items: List<T> = emptyList(), val nextCursor: String? = null, val total: Int? = null)

@Serializable
data class SearchResponse(val items: List<MessageSummary> = emptyList(), val total: Int = 0, val nextCursor: String? = null)

@Serializable
data class ActionRequest(
    val action: String,
    val messageIds: List<String>? = null,
    val threadIds: List<String>? = null,
    val folderId: String? = null,
    val labelId: String? = null,
)

@Serializable
sealed interface AttachmentRef

@Serializable
@kotlinx.serialization.SerialName("upload")
data class UploadRef(val uploadId: String) : AttachmentRef

@Serializable
@kotlinx.serialization.SerialName("forward")
data class ForwardRef(val messageId: String, val attachmentId: String) : AttachmentRef

@Serializable
data class SendRequest(
    val accountId: String,
    val to: List<Address> = emptyList(),
    val cc: List<Address> = emptyList(),
    val bcc: List<Address> = emptyList(),
    val subject: String = "",
    val html: String = "",
    val text: String? = null,
    val mode: String = "new",
    val relatedMessageId: String? = null,
    val attachments: List<AttachmentRef> = emptyList(),
)

@Serializable
data class SendResponse(val outboxId: String, val sendAt: Long = 0, val undoSeconds: Int = 0)

@Serializable
data class CancelSendResponse(val ok: Boolean = false, val request: SendRequest? = null, val reason: String? = null)

@Serializable
data class UploadedFile(val id: String, val filename: String = "", val contentType: String = "", val size: Long = 0)

@Serializable
data class Signature(
    val id: String,
    val accountId: String? = null,
    val name: String = "",
    val html: String = "",
    val isDefaultNew: Boolean = false,
    val isDefaultReply: Boolean = false,
)

@Serializable
data class Sheet(val name: String = "", val rows: List<List<String>> = emptyList())

@Serializable
data class AttachmentPreview(
    val kind: String = "unsupported",
    val filename: String = "",
    val contentType: String = "",
    val size: Long = 0,
    val html: String? = null,
    val text: String? = null,
    val sheets: List<Sheet>? = null,
    val truncated: Boolean = false,
)

@Serializable
data class NewMailPreview(
    val messageId: String,
    val threadId: String,
    val accountId: String = "",
    val from: Address = Address(),
    val subject: String = "",
    val snippet: String = "",
)

/** One SSE event from GET /api/events. Only `type` is always present. */
@Serializable
data class RealtimeEvent(
    val type: String,
    val accountId: String? = null,
    val messages: List<NewMailPreview> = emptyList(),
    val settings: UserSettings? = null,
    val notification: JsonObject? = null,
)

@Serializable
data class ApiErrorBody(val error: String = "")
