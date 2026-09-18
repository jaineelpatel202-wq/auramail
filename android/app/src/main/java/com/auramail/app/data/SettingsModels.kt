package com.auramail.app.data

import kotlinx.serialization.Serializable

/*
 * Settings-area payloads (accounts, filters, keys, integrations, users…). Mirrors shared/types.ts.
 * Partial updates are sent as hand-built JsonObjects (see SettingsApi.kt) so an explicit `null` can be sent when it matters.
 */

@Serializable
data class PresetEndpoint(val host: String = "", val port: Int = 993, val secure: Boolean = true)

@Serializable
data class ProviderPreset(
    val id: String,
    val name: String,
    val imap: PresetEndpoint = PresetEndpoint(),
    val smtp: PresetEndpoint = PresetEndpoint(port = 465),
    val note: String? = null,
)

@Serializable
data class EndpointInput(
    val host: String,
    val port: Int,
    val secure: Boolean,
    val user: String,
    val password: String? = null,
)

@Serializable
data class AccountInput(
    val email: String,
    val displayName: String,
    val color: String,
    val provider: String,
    val syncDays: Int,
    val imap: EndpointInput,
    val smtp: EndpointInput,
)

@Serializable
data class TestPart(val ok: Boolean = false, val error: String? = null, val latencyMs: Long? = null, val folderCount: Int? = null)

@Serializable
data class ConnectionTestResult(val imap: TestPart = TestPart(), val smtp: TestPart = TestPart())

@Serializable
data class ImapStatus(
    val state: String = "disconnected",
    val host: String = "",
    val lastConnectedAt: Long? = null,
    val lastError: String? = null,
    val latencyMs: Long? = null,
    val idleSupported: Boolean = false,
    val lastEventAt: Long? = null,
)

@Serializable
data class SmtpStatus(val state: String = "unknown", val host: String = "", val lastCheckedAt: Long? = null, val lastError: String? = null, val latencyMs: Long? = null)

@Serializable
data class SyncProgress(val done: Int = 0, val total: Int = 0, val folder: String = "")

@Serializable
data class SyncStatus(
    val lastSyncAt: Long? = null,
    val nextSyncAt: Long? = null,
    val inProgress: Boolean = false,
    val progress: SyncProgress? = null,
    val messagesStored: Int = 0,
    val folderCount: Int = 0,
)

@Serializable
data class AccountStatus(
    val accountId: String,
    val email: String = "",
    val displayName: String = "",
    val color: String = "#0a84ff",
    val imap: ImapStatus = ImapStatus(),
    val smtp: SmtpStatus = SmtpStatus(),
    val sync: SyncStatus = SyncStatus(),
)

@Serializable
data class FilterCondition(val field: String = "from", val operator: String = "contains", val value: String = "")

/** { type: 'move', folderId } | { type: 'categorize', category } | { type: 'forward', to } | { type: 'mark_read' | 'flag' | 'mark_spam' | 'trash' | 'no_notify' } */
@Serializable
data class FilterAction(val type: String, val folderId: String? = null, val category: String? = null, val to: String? = null)

@Serializable
data class MailFilter(
    val id: String,
    val name: String = "",
    val accountId: String? = null,
    val enabled: Boolean = true,
    val priority: Int = 0,
    val matchType: String = "all",
    val conditions: List<FilterCondition> = emptyList(),
    val actions: List<FilterAction> = emptyList(),
    val stopProcessing: Boolean = false,
    val matchCount: Int = 0,
    val lastMatchedAt: Long? = null,
)

@Serializable
data class FilterTestResult(val matched: Int = 0, val sample: List<MessageSummary> = emptyList())

@Serializable
data class FilterRunResult(val matched: Int = 0, val affected: Int = 0)

@Serializable
data class PgpKey(
    val id: String,
    val kind: String = "own",
    val email: String = "",
    val name: String = "",
    val fingerprint: String = "",
    val algorithm: String = "",
    val hasPrivate: Boolean = false,
    val accountId: String? = null,
    val createdAt: Long = 0,
    val expiresAt: Long? = null,
)

@Serializable
data class OAuthIntegration(
    val configured: Boolean = false,
    val connected: Boolean = false,
    val email: String? = null,
    val scopes: List<String> = emptyList(),
)

@Serializable
data class DropboxIntegration(val connected: Boolean = false, val email: String? = null)

@Serializable
data class IntegrationsState(
    val google: OAuthIntegration = OAuthIntegration(),
    val microsoft: OAuthIntegration = OAuthIntegration(),
    val dropbox: DropboxIntegration = DropboxIntegration(),
)

@Serializable
data class OAuthConfig(
    val configured: Boolean = false,
    val clientId: String? = null,
    val tenant: String? = null,
    val redirectUri: String? = null,
    val scopes: List<String> = emptyList(),
)

@Serializable
data class AIStatus(
    val provider: String = "local",
    val available: Boolean = false,
    val model: String = "",
    val ollamaDetected: Boolean = false,
    val models: List<String> = emptyList(),
    val cacheEntries: Int = 0,
    val note: String? = null,
    /** Private Gemma engine inside the server; null on servers that predate it. */
    val gemma: GemmaStatus? = null,
    val aura: AuraStats? = null,
)

@Serializable
data class GemmaDownload(val state: String = "", val received: Long = 0, val total: Long = 0, val error: String? = null)

@Serializable
data class GemmaModelInfo(
    val id: String,
    val label: String = "",
    /** "chat" | "embed" */
    val kind: String = "chat",
    val sizeMB: Int = 0,
    val ramMB: Int = 0,
    val installed: Boolean = false,
    /** false when this server doesn't have the memory to ever load it */
    val fits: Boolean = true,
    val download: GemmaDownload? = null,
)

@Serializable
data class GemmaRuntime(val chat: Boolean = false, val embed: Boolean = false)

@Serializable
data class GemmaStatus(
    val runtimeInstalled: GemmaRuntime = GemmaRuntime(),
    val models: List<GemmaModelInfo> = emptyList(),
    val running: Boolean = false,
    val loaded: List<String> = emptyList(),
    val totalMemoryMB: Int = 0,
    val lastError: String? = null,
    val cooldownMinutes: Int = 0,
)

@Serializable
data class AuraStats(val notes: Int = 0, val lessons: Int = 0, val embeddedReplies: Int = 0, val replies: Int = 0)

@Serializable
data class AuraNote(val id: String, val text: String = "", val accountId: String? = null, val createdAt: Long = 0)

@Serializable
data class AuraLesson(
    val id: String,
    val accountId: String = "",
    val subject: String = "",
    val from: String = "",
    /** what AuraAI learned to write (the version you actually sent) */
    val text: String = "",
    val model: String = "",
    val createdAt: Long = 0,
)

/** GET /api/ai/aura */
@Serializable
data class AuraMemory(val notes: List<AuraNote> = emptyList(), val lessons: List<AuraLesson> = emptyList(), val stats: AuraStats = AuraStats())

@Serializable
data class ClearCacheResult(val ok: Boolean = false, val removed: Int = 0)

@Serializable
data class OkResult(val ok: Boolean = false)

/** GET /api/auth/sessions */
@Serializable
data class DeviceSession(val id: String, val label: String = "Unknown device", val createdAt: Long = 0, val lastSeenAt: Long = 0, val current: Boolean = false)

@Serializable
data class RevokeResult(val ok: Boolean = false, val revoked: Int = 0)
