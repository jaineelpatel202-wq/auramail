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
    val disabled: Boolean = false,
    val createdAt: Long = 0,
    val lastLoginAt: Long? = null,
) {
    val isAdmin: Boolean get() = role == "admin"
}

@Serializable
data class AuthState(val setupRequired: Boolean = false, val user: User? = null)

/** `{ user }` from the auth routes. The server can answer without a user (for example while a second step is due). */
@Serializable
data class UserEnvelope(val user: User? = null) {
    fun require(): User = user ?: throw IllegalStateException("The server didn’t return your account. Try signing in again.")
}

/** POST /auth/login: either signed in (`user`), or a second step is due (`mfa`). */
@Serializable
data class LoginResponse(val user: User? = null, val mfa: MfaChallenge? = null)

@Serializable
data class MfaChallenge(
    val required: Boolean = true,
    /** No factor yet: set up an authenticator app before signing in. */
    val enrol: Boolean = false,
    val methods: List<String> = emptyList(),
    val recoveryCodes: Int = 0,
    val passkeysAvailable: Boolean = false,
)

/** POST /auth/2fa/enrol/totp/start */
@Serializable
data class TotpStart(val secret: String, val uri: String, val qr: String? = null)

/** POST /auth/2fa/enrol/totp: recovery codes when first issued, and the user once signed in. */
@Serializable
data class EnrolResult(val recoveryCodes: List<String> = emptyList(), val user: User? = null)

@Serializable
data class LoginRequest(val email: String, val password: String)

/* Settings — defaults mirror DEFAULT_SETTINGS in server/src/services/settings.ts. */

@Serializable
data class Appearance(
    /** The app's whole identity (palette, type, mark): halo (default), obsidian, fold or classic (the original glass). */
    val brand: String = "halo",
    val mode: String = "light",
    val accent: String = "blue",
    val backdrop: String = "aurora",
    val glass: String = "standard",
    val density: String = "comfortable",
    val fontSize: String = "medium",
    val reduceMotion: Boolean = false,
    val emailBodyTheme: String = "paper",
)

@Serializable
data class Reading(
    val markAsReadOnOpen: Boolean = false,
    val markAsReadDelaySeconds: Int = 0,
    val conversationView: Boolean = true,
    val showFollowUpTags: Boolean = true,
    val blockRemoteImages: Boolean = false,
    val openMode: String = "split",
    /** Web only: where the reading pane sits (right, bottom, off). Kept so the phone doesn't drop it. */
    val readingPane: String = "right",
    /** Outlook's Focused / Other tabs on the inbox */
    val focusedInbox: Boolean = false,
)

/** { kind: 'mailbox', mailbox } | { kind: 'folder', folderId } | { kind: 'label', labelId } */
@Serializable
data class FavoriteItem(
    val kind: String,
    val mailbox: String? = null,
    val folderId: String? = null,
    val labelId: String? = null,
    val category: String? = null,
) {
    val key: String get() = when (kind) {
        "mailbox" -> "m:$mailbox"
        "folder" -> "f:$folderId"
        else -> "l:$labelId"
    }

    companion object {
        fun mailbox(box: String) = FavoriteItem("mailbox", mailbox = box)
        fun folder(id: String) = FavoriteItem("folder", folderId = id)
        fun label(id: String) = FavoriteItem("label", labelId = id)
        val DEFAULTS = listOf("inbox", "flagged", "drafts", "sent", "junk", "archive", "trash").map { mailbox(it) }
    }
}

@Serializable
data class Sidebar(
    val favorites: List<FavoriteItem> = FavoriteItem.DEFAULTS,
    /** Favourites folded away to a single header line */
    val favoritesCollapsed: Boolean = false,
)

@Serializable
data class Sending(
    val undoSendSeconds: Int = 10,
    val defaultAccountId: String? = null,
    val defaultReply: String = "reply",
    val encryptByDefault: Boolean = false,
)

@Serializable
data class NotificationPrefs(
    val enabled: Boolean = true,
    val push: Boolean = true,
    val sound: Boolean = false,
    val inboxOnly: Boolean = true,
    val showPreview: Boolean = true,
    val showWhileOpen: Boolean = true,
    val calendarSuggestions: Boolean = true,
)

@Serializable
data class AiPrefs(
    val provider: String = "local",
    /** Private Gemma model inside the server (provider "gemma"): "gemma3-1b" | "gemma4-e2b" */
    val gemmaModel: String = "gemma3-1b",
    val ollamaUrl: String = "http://127.0.0.1:11434",
    val ollamaModel: String = "llama3.2:3b",
    val compatibleUrl: String = "http://127.0.0.1:1234/v1",
    val compatibleModel: String = "",
    val compatibleApiKey: String = "",
    val tone: String = "professional",
    val learnFromSent: Boolean = true,
    val smartSuggestions: Boolean = true,
    val writingAssist: Boolean = true,
    val cacheResponses: Boolean = true,
    val includeAttachments: Boolean = true,
    /** Match past emails by meaning with EmbeddingGemma */
    val semanticMemory: Boolean = true,
    /** AuraAI: bring notes and sender knowledge into every AI feature */
    val auraMemory: Boolean = true,
    /** AuraAI: learn from AI drafts you actually send */
    val auraLessons: Boolean = true,
)

@Serializable
data class SpamPrefs(val enabled: Boolean = true, val sensitivity: String = "medium", val moveToJunk: Boolean = true)

@Serializable
data class SyncPrefs(val initialDays: Int = 90, val pollMinutes: Int = 5)

@Serializable
data class UserSettings(
    val appearance: Appearance = Appearance(),
    val reading: Reading = Reading(),
    val sidebar: Sidebar = Sidebar(),
    val sending: Sending = Sending(),
    val notifications: NotificationPrefs = NotificationPrefs(),
    val ai: AiPrefs = AiPrefs(),
    val spam: SpamPrefs = SpamPrefs(),
    val sync: SyncPrefs = SyncPrefs(),
    /** Out-of-office: answer new mail automatically */
    val autoReply: AutoReplySettings = AutoReplySettings(),
    /** Reusable email bodies ("My templates") */
    val templates: List<MailTemplate> = emptyList(),
    /** One-tap multi-step actions (Outlook's Quick steps) */
    val quickSteps: List<QuickStep> = emptyList(),
    /** Named lists of recipients, expanded when picked in To/Cc/Bcc */
    val contactGroups: List<ContactGroup> = emptyList(),
    /** Addresses (a@b.com) or whole domains (@b.com) whose mail goes straight to Junk */
    val blockedSenders: List<String> = emptyList(),
    /** Where "Report phishing" forwards the email; empty = only mark it as junk and block the sender */
    val phishingReportAddress: String = "report@phishing.gov.uk",
)

@Serializable
data class AutoReplySettings(
    val enabled: Boolean = false,
    /** Only between startAt and endAt (otherwise whenever enabled) */
    val scheduled: Boolean = false,
    val startAt: Long? = null,
    val endAt: Long? = null,
    val subject: String = "Out of office",
    val html: String = "",
    /** Linked accounts that answer; empty = every account */
    val accountIds: List<String> = emptyList(),
    /** Only answer people in the contact book */
    val contactsOnly: Boolean = false,
)

@Serializable
data class MailTemplate(val id: String, val name: String = "", val subject: String = "", val html: String = "")

/**
 * A quick step: actions run in order. Each action is `{ "type": … }` plus, for some types, one field:
 * move → folderId, categorize → category, label → labelId, snooze → hours, forward → to.
 */
@Serializable
data class QuickStep(val id: String, val name: String = "", val actions: List<kotlinx.serialization.json.JsonObject> = emptyList())

@Serializable
data class ContactGroup(val id: String, val name: String = "", val members: List<Address> = emptyList())

/** Per-conversation Outlook-style state (pinned, snoozed, ignored, flag due date). */
@Serializable
data class ThreadState(
    val pinned: Boolean = false,
    val snoozedUntil: Long? = null,
    val ignored: Boolean = false,
    val dueAt: Long? = null,
    val reminderAt: Long? = null,
)

@Serializable
data class ServerEndpoint(val host: String = "", val port: Int = 993, val secure: Boolean = true, val user: String = "")

@Serializable
data class Account(
    val id: String,
    val email: String,
    val displayName: String = "",
    val color: String = "#3B82F6",
    val provider: String = "",
    val syncEnabled: Boolean = true,
    val syncDays: Int = 90,
    val sortOrder: Int = 0,
    /** Set when the mailbox is signed in with Google/Microsoft instead of a password ("google" / "microsoft"). */
    val oauthProvider: String? = null,
    /** The OAuth grant expired or was revoked — offer a Reconnect button. */
    val needsReconnect: Boolean = false,
    /** When this mailbox was last signed in; refreshed on every link *and* relink, so a fresh sign-in is detectable. */
    val oauthConnectedAt: Long? = null,
    val saveCopyToSent: String = "auto",
    val imap: ServerEndpoint = ServerEndpoint(),
    val smtp: ServerEndpoint = ServerEndpoint(port = 465),
    val createdAt: Long = 0,
    val lastSyncAt: Long? = null,
) {
    val title: String get() = displayName.ifBlank { email }

    /** "Google" / "Microsoft", or null for a password mailbox. */
    val oauthLabel: String? get() = when (oauthProvider) {
        "google" -> "Google"
        "microsoft" -> "Microsoft"
        else -> null
    }
}

@Serializable
data class Folder(
    val id: String,
    val accountId: String,
    val name: String,
    val path: String = "",
    val delimiter: String = "/",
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
    /** Importance the sender set (null = normal) */
    val importance: String? = null,
    /** The sender asked for a read receipt */
    val wantsReadReceipt: Boolean = false,
    /** Conversation state (pinned, snoozed, flag due date) */
    val state: ThreadState? = null,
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
    val isFollowUp: Boolean = false,
    val isSpam: Boolean = false,
    val category: String = "primary",
    val hasAttachments: Boolean = false,
    val attachments: List<AttachmentMeta> = emptyList(),
    val labelIds: List<String> = emptyList(),
    val html: String? = null,
    val text: String? = null,
    val security: Security = Security(),
    val importance: String? = null,
    val wantsReadReceipt: Boolean = false,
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
    /** Pinned, snoozed, flag due date… */
    val state: ThreadState? = null,
)

@Serializable
data class ThreadDetail(val threadId: String, val subject: String = "", val messages: List<MessageDetail> = emptyList())

@Serializable
data class Page<T>(val items: List<T> = emptyList(), val nextCursor: String? = null, val total: Int? = null)

@Serializable
data class SearchResponse(val items: List<MessageSummary> = emptyList(), val total: Int = 0, val nextCursor: String? = null, val tookMs: Double = 0.0)

@Serializable
data class ActionRequest(
    val action: String,
    val messageIds: List<String>? = null,
    val threadIds: List<String>? = null,
    val folderId: String? = null,
    val labelId: String? = null,
    val category: String? = null,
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
    val encrypt: Boolean? = null,
    val sign: Boolean? = null,
    /** AuraMail-side draft this send supersedes (deleted by the server once sent). */
    val draftId: String? = null,
    /** Mail-server draft superseded by this send ("Continue editing"); removed from Drafts after sending. */
    val replacesMessageId: String? = null,
    /** Schedule send: deliver at this time instead of now */
    val sendAt: Long? = null,
    /** high | normal | low */
    val importance: String? = null,
    /** Ask the recipient's mail app to send a read receipt */
    val readReceipt: Boolean? = null,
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
    /** status:updated */
    val status: AccountStatus? = null,
    /** sync:progress */
    val done: Int? = null,
    val total: Int? = null,
    val folder: String? = null,
)

@Serializable
data class ApiErrorBody(val error: String = "", val details: kotlinx.serialization.json.JsonElement? = null)
