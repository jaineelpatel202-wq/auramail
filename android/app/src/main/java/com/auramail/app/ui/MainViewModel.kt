package com.auramail.app.ui

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.auramail.app.AuraMailApp
import com.auramail.app.data.Account
import com.auramail.app.data.ActionRequest
import com.auramail.app.data.Address
import com.auramail.app.data.AttachmentMeta
import com.auramail.app.data.Folder
import com.auramail.app.data.Label
import com.auramail.app.data.SendRequest
import com.auramail.app.data.Signature
import com.auramail.app.data.ThreadSummary
import com.auramail.app.data.User
import com.auramail.app.data.UserSettings
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import com.auramail.app.data.AppJson
import com.auramail.app.data.FavoriteItem
import com.auramail.app.data.setup
import com.auramail.app.data.notifications
import com.auramail.app.data.patchThreadState
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** A string field of a JSON object (numbers too), or null. */
fun JsonObject.str(key: String): String? = (this[key] as? kotlinx.serialization.json.JsonPrimitive)?.content

/** Deep-merges a settings patch into the current settings JSON (objects merge, everything else replaces). */
fun deepMerge(base: JsonObject, patch: JsonObject): JsonObject {
    val out = base.toMutableMap()
    for ((k, v) in patch) {
        val b = out[k]
        out[k] = if (b is JsonObject && v is JsonObject) deepMerge(b, v) else v
    }
    return JsonObject(out)
}

/** What the message list is showing. Mirrors the `view` parameter of GET /api/messages. */
sealed interface Mailbox {
    data class Unified(val box: String) : Mailbox
    data class AccountBox(val accountId: String, val box: String) : Mailbox
    data class FolderBox(val folderId: String) : Mailbox
    data class LabelBox(val labelId: String) : Mailbox

    fun query(): Map<String, Any?> = when (this) {
        is Unified -> mapOf("view" to "unified", "mailbox" to box)
        is AccountBox -> mapOf("view" to "account", "accountId" to accountId, "mailbox" to box)
        is FolderBox -> mapOf("view" to "folder", "folderId" to folderId)
        is LabelBox -> mapOf("view" to "label", "labelId" to labelId)
    }
}

/** Everything the composer needs to start. Built from a message for replies/forwards. */
data class ComposeDraft(
    val mode: String = "new",
    val accountId: String? = null,
    val to: List<Address> = emptyList(),
    val cc: List<Address> = emptyList(),
    val bcc: List<Address> = emptyList(),
    val subject: String = "",
    val body: String = "",
    val quotedHtml: String? = null,
    val relatedMessageId: String? = null,
    val forwardFrom: String? = null,
    val forwardAttachments: List<AttachmentMeta> = emptyList(),
    /** Set when the draft is the exact HTML of a cancelled send (undo) or a draft being continued. */
    val rawHtml: String? = null,
    /** AuraMail draft being continued (autosave updates it; sending deletes it). */
    val draftId: String? = null,
    /** Mail-server draft being continued ("Continue editing"); removed from Drafts after sending. */
    val replacesMessageId: String? = null,
    /** Attachments carried over from a cancelled send or a saved draft (shown as "Attached file"). */
    val carried: List<com.auramail.app.data.AttachmentRef> = emptyList(),
    val encrypt: Boolean? = null,
    val sign: Boolean? = null,
    /** Body to start with that is not a finished email: signature and quote are still added (brokerage offers). */
    val initialHtml: String? = null,
    /** Open the AI panel straight away ("Draft reply with AI"). */
    val openAi: Boolean = false,
)

/** Top-level areas of the app (drawer destinations). Mail, Dashboard and Settings are built; the rest arrive in a later update. */
enum class AppArea(val title: String, val blurb: String) {
    Mail("Mail", "All your inboxes in one place."),
    Dashboard("Dashboard", "Your week in mail: who writes to you, when, and how it compares with last week."),
    Calendar("Calendar", "Invitations people email you, alongside the meetings you organise in AuraMail."),
    Tasks("To Do", "Tasks you make from emails, with due dates and a star for what matters."),
    Ask("Ask AI", "Ask questions about your email and get answers with the messages they came from."),
    Contacts("Contacts", "Everyone you email with, grouped by domain, with notes and favourites."),
    Notifications("Notifications", "New-mail alerts, calendar suggestions and delivery problems in one list."),
    Status("Status", "Live connection health for every linked account: IMAP, SMTP and sync progress."),
    Settings("Settings", "Accounts, appearance, filters, signatures and everything else."),
}

/** Settings sections (one file each under ui/settings). */
enum class SettingsId { Profile, Accounts, Signatures, Filters, Labels, Favorites, Reading, Sending, Sync, AutoReplies, Templates, QuickSteps, ContactGroups, Blocked, Appearance, Notifications, Ai, Spam, Integrations, Privacy, Security, Users, Data }

sealed interface Route {
    data object Mail : Route
    data class Thread(val threadId: String, val subject: String) : Route
    data class Compose(val draft: ComposeDraft) : Route
    /** "New meeting": emails a calendar invitation (POST /calendar/meetings). */
    data class NewMeeting(val attendees: String = "") : Route
    data class Search(val query: String = "") : Route
    data class Attachment(val messageId: String, val meta: AttachmentMeta) : Route
    data object Dashboard : Route
    data object Outbox : Route
    /** Divert (auto-forward) log; optionally focused on one filter. */
    data class DivertLog(val filterId: String? = null, val filterName: String? = null) : Route
    /** Placeholder for areas that are not built yet (Ask AI, Contacts, Notifications, Status). */
    data class Area(val area: AppArea) : Route
    data object Settings : Route
    data class Section(val id: SettingsId) : Route
    data class AccountDetail(val accountId: String) : Route
    data object AccountWizard : Route
    data class FilterEditor(val filter: com.auramail.app.data.MailFilter?, val seedAccountId: String? = null) : Route
    data class SignatureEditor(val signature: Signature?, val accountId: String? = null) : Route
    data class IntegrationConnect(val provider: String) : Route
}

/** Routes that show the navigation drawer button instead of Back. */
val Route.isTopLevel: Boolean get() = this == Route.Mail || this == Route.Dashboard || this is Route.Area || this == Route.Settings

enum class Phase { Loading, Setup, SignedOut, SignedIn }

data class UiMessage(val text: String, val actionLabel: String? = null, val action: (() -> Unit)? = null)

class MainViewModel(app: Application) : AndroidViewModel(app) {
    val api = (app as AuraMailApp).api
    private val realtime = (app as AuraMailApp).realtime
    private val device = (app as AuraMailApp).device

    /* ───── This-phone privacy: screenshots and app lock (stored only on the device) ───── */
    var allowScreenshots by mutableStateOf(device.allowScreenshots)
        private set
    var appLock by mutableStateOf(device.appLock)
        private set
    var lockAfterMinutes by mutableStateOf(device.lockAfterMinutes)
        private set
    /** True while the app-lock screen is shown. */
    var locked by mutableStateOf(device.appLock && api.hasSession)
        private set
    private var backgroundedAt = 0L

    fun updateAllowScreenshots(v: Boolean) {
        device.allowScreenshots = v
        allowScreenshots = v
    }

    fun updateAppLock(v: Boolean) {
        device.appLock = v
        appLock = v
    }

    fun updateLockAfter(minutes: Int) {
        device.lockAfterMinutes = minutes
        lockAfterMinutes = minutes
    }

    /** Whether we already asked for the notification permission (asked once, then only from Settings). */
    var askedNotificationPermission: Boolean
        get() = device.askedNotifications
        set(v) { device.askedNotifications = v }

    fun unlock() {
        locked = false
    }

    var phase by mutableStateOf(Phase.Loading)
        private set
    var bootError by mutableStateOf<String?>(null)
        private set
    var user by mutableStateOf<User?>(null)
        private set
    var settings by mutableStateOf(UserSettings())
        private set
    var accounts by mutableStateOf<List<Account>>(emptyList())
        private set
    var folders by mutableStateOf<List<Folder>>(emptyList())
        private set
    var labels by mutableStateOf<List<Label>>(emptyList())
        private set
    var signatures by mutableStateOf<List<Signature>>(emptyList())
        private set

    var mailbox by mutableStateOf<Mailbox>(Mailbox.Unified("inbox"))
        private set
    var threads by mutableStateOf<List<ThreadSummary>>(emptyList())
        private set
    var total by mutableStateOf<Int?>(null)
        private set
    private var nextCursor: String? = null
    val hasMore get() = nextCursor != null
    var listLoading by mutableStateOf(false)
        private set
    var refreshing by mutableStateOf(false)
        private set
    var listError by mutableStateOf<String?>(null)
        private set
    var unreadOnly by mutableStateOf(false)
        private set

    /** Inbox Focused / Other tab (Settings → Reading → Focused inbox). */
    var focusTab by mutableStateOf("focused")
        private set

    /** True when the list shows Focused / Other tabs: the inbox, with the setting on and no category chosen. */
    val focusActive: Boolean
        get() {
            if (!settings.reading.focusedInbox || category != null) return false
            return when (val b = mailbox) {
                is Mailbox.Unified -> b.box == "inbox"
                is Mailbox.AccountBox -> b.box == "inbox"
                is Mailbox.FolderBox -> folder(b.folderId)?.specialUse == "inbox"
                else -> false
            }
        }

    fun setFocus(tab: String) {
        if (focusTab == tab) return
        focusTab = tab
        threads = emptyList()
        selected.clear()
        reloadList()
    }

    /** Category filter for the list (primary, work, …); null = all. */
    var category by mutableStateOf<String?>(null)
        private set

    /** Multi-select (long-press): selected thread ids. Empty = not selecting. */
    val selected = androidx.compose.runtime.mutableStateListOf<String>()
    val selecting: Boolean get() = selected.isNotEmpty()

    fun toggleSelect(threadId: String) {
        if (threadId in selected) selected.remove(threadId) else selected.add(threadId)
    }

    fun selectAll() {
        selected.clear()
        selected.addAll(threads.map { it.threadId })
    }

    fun clearSelection() = selected.clear()

    fun setCategoryFilter(value: String?) {
        if (category == value) return
        category = value
        threads = emptyList()
        selected.clear()
        reloadList()
    }

    /** Applies an action to every selected conversation, then leaves selection mode. */
    fun bulk(action: String, folderId: String? = null, labelId: String? = null, category: String? = null) {
        val ids = selected.toList()
        if (ids.isEmpty()) return
        selected.clear()
        threadAction(ids, action, folderId, labelId, category = category)
    }

    /** Unread notifications (drawer badge); kept current by SSE `notification:new`. */
    var unreadNotifications by mutableStateOf(0)
        private set
    /** Bumped on every `notification:new` so an open Notifications screen refreshes. */
    var notificationEvents by mutableStateOf(0)
        private set
    /** Live account status from SSE `status:updated` / `sync:progress` (merged over the last GET /status). */
    val liveStatus = androidx.compose.runtime.mutableStateMapOf<String, com.auramail.app.data.AccountStatus>()
    /** Open Ask AI conversation (survives opening a referenced email and coming back). */
    var askConversationId by mutableStateOf<String?>(null)
    var askAccountId by mutableStateOf<String?>(null)

    /** Recent searches — memory only, gone when the app closes. */
    val recentSearches = mutableStateListOf<String>()

    fun rememberSearch(q: String) {
        val t = q.trim()
        if (t.length < 2) return
        recentSearches.remove(t)
        recentSearches.add(0, t)
        while (recentSearches.size > 8) recentSearches.removeAt(recentSearches.lastIndex)
    }

    fun reloadNotificationCount() = viewModelScope.launch {
        runCatching { api.notifications() }.onSuccess { list -> unreadNotifications = list.count { !it.isRead } }
    }

    fun updateUnreadNotifications(n: Int) {
        unreadNotifications = n
    }

    /** Dashboard filters survive leaving the screen (e.g. opening a sender's emails and coming back). */
    var dashboardFilters by mutableStateOf<com.auramail.app.data.DashboardFilters?>(null)

    val backStack = mutableStateListOf<Route>(Route.Mail)
    val current: Route get() = backStack.last()

    private val _messages = MutableSharedFlow<UiMessage>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()

    private var listJob: Job? = null
    private var refreshDebounce: Job? = null

    init {
        viewModelScope.launch { api.unauthorized.collect { if (phase == Phase.SignedIn) signedOut("Your session ended. Please sign in again.") } }
        viewModelScope.launch { realtime.events.collect { onRealtime(it) } }
        if (autoBoot) boot()
    }

    fun boot() {
        phase = Phase.Loading
        bootError = null
        viewModelScope.launch {
            try {
                val state = api.authState()
                when {
                    state.setupRequired -> phase = Phase.Setup
                    state.user == null -> {
                        api.clearSession()
                        phase = Phase.SignedOut
                    }
                    else -> enter(state.user)
                }
            } catch (e: Exception) {
                // Without a session there is nothing to wait for: show sign-in (it reports connection problems itself).
                if (!api.hasSession) phase = Phase.SignedOut else bootError = e.message ?: "Can't reach the server"
            }
        }
    }

    /** Called by the sign-in screen after the server address changes: a brand-new server needs its first admin. */
    suspend fun checkSetupRequired(): Boolean {
        val state = api.authState()
        if (state.setupRequired) phase = Phase.Setup
        return state.setupRequired
    }

    suspend fun completeSetup(name: String, email: String, password: String) {
        val u = api.setup(name, email, password)
        enter(u)
    }

    fun showSignIn() {
        phase = Phase.SignedOut
    }

    /** Signs in, or returns the second step the server wants (authenticator code, or setting one up). */
    suspend fun login(email: String, password: String): com.auramail.app.data.MfaChallenge? {
        val r = api.login(email, password)
        r.user?.let { enter(it); return null }
        return r.mfa ?: throw IllegalStateException("The server didn’t sign you in. Check AuraMail is up to date and try again.")
    }

    suspend fun verifySecondFactor(code: String) = enter(api.verifySecondFactor(code))

    /** After enrolling an authenticator mid sign-in: the recovery codes to show, then [finishEnrolment] signs in. */
    suspend fun enrolAuthenticator(secret: String, code: String): com.auramail.app.data.EnrolResult = api.finishTotpEnrolment(secret, code)

    fun finishEnrolment(u: User) = enter(u)

    fun cancelSecondStep() {
        api.clearSession()
    }

    private fun enter(u: User) {
        user = u
        backStack.clear()
        backStack.add(Route.Mail)
        phase = Phase.SignedIn
        realtime.start(viewModelScope)
        loadChrome()
        reloadList()
        pendingThread?.let { navigate(Route.Thread(it, "")); pendingThread = null }
        // Register this phone for push (no-op without a Firebase config in the build).
        viewModelScope.launch { com.auramail.app.push.PushRegistration.register(getApplication(), api) }
        com.auramail.app.push.MailListenerService.start(getApplication())
    }

    fun logout() {
        viewModelScope.launch {
            // Stop push to this phone first (needs the session).
            com.auramail.app.push.MailListenerService.stop(getApplication())
            com.auramail.app.push.PushRegistration.unregister(getApplication(), api)
            com.auramail.app.push.Notifier.cancelAll(getApplication())
            api.logout()
            signedOut(null)
        }
    }

    private fun signedOut(reason: String?) {
        realtime.stop()
        locked = false
        user = null
        threads = emptyList()
        accounts = emptyList()
        folders = emptyList()
        labels = emptyList()
        backStack.clear()
        backStack.add(Route.Mail)
        phase = Phase.SignedOut
        (getApplication<AuraMailApp>()).wipeLocalCaches()
        reason?.let { toast(it) }
    }

    /** Sidebar data: accounts, folders, labels, settings, signatures — fetched fresh every time. */
    fun loadChrome() {
        viewModelScope.launch { runCatching { api.settings() }.onSuccess { settings = it } }
        viewModelScope.launch { runCatching { api.accounts() }.onSuccess { accounts = it.sortedBy { a -> a.sortOrder } } }
        viewModelScope.launch { runCatching { api.folders() }.onSuccess { folders = it } }
        viewModelScope.launch { runCatching { api.labels() }.onSuccess { labels = it } }
        viewModelScope.launch { runCatching { api.signatures() }.onSuccess { signatures = it } }
        reloadNotificationCount()
    }

    /** Called when the app returns to the foreground: nothing is kept, so re-ask the server. */
    fun onForeground() {
        inForeground = true
        stopRealtimeJob?.cancel()
        if (phase != Phase.SignedIn) return
        if (appLock && backgroundedAt > 0 && System.currentTimeMillis() - backgroundedAt >= lockAfterMinutes * 60_000L) locked = true
        realtime.start(viewModelScope)
        loadChrome()
        refresh(silent = true)
    }

    /** Opens a conversation from a tapped notification (after sign-in completes if needed). */
    var pendingThread: String? = null
        private set

    fun openFromNotification(threadId: String) {
        if (phase == Phase.SignedIn) navigate(Route.Thread(threadId, "")) else pendingThread = threadId
    }

    var inForeground = true
        private set
    private var stopRealtimeJob: Job? = null

    /** The live connection stays up for a while in the background so new-mail alerts keep coming (no FCM needed). */
    fun onBackground() {
        backgroundedAt = System.currentTimeMillis()
        inForeground = false
        stopRealtimeJob?.cancel()
        stopRealtimeJob = viewModelScope.launch {
            delay(BACKGROUND_LIVE_MS)
            realtime.stop()
        }
    }

    /* ───────────── Message list ───────────── */

    fun open(box: Mailbox) {
        mailbox = box
        selected.clear()
        threads = emptyList()
        total = null
        backStack.clear()
        backStack.add(Route.Mail)
        reloadList()
    }

    fun toggleUnreadOnly() {
        unreadOnly = !unreadOnly
        threads = emptyList()
        reloadList()
    }

    private fun listQuery(cursor: String?) = mailbox.query() + mapOf(
        "threaded" to true,
        "limit" to 40,
        "cursor" to cursor,
        "unreadOnly" to if (unreadOnly) true else null,
        "category" to category,
        "focus" to if (focusActive) focusTab else null,
    )

    private fun reloadList() {
        listJob?.cancel()
        listLoading = true
        listError = null
        listJob = viewModelScope.launch {
            try {
                val page = api.threads(listQuery(null))
                threads = page.items
                total = page.total
                nextCursor = page.nextCursor
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                listError = e.message ?: "Couldn't load mail"
            } finally {
                listLoading = false
            }
        }
    }

    fun refresh(silent: Boolean = false) {
        if (!silent) refreshing = true
        viewModelScope.launch {
            try {
                val page = api.threads(listQuery(null))
                threads = page.items
                total = page.total
                nextCursor = page.nextCursor
                listError = null
            } catch (e: Exception) {
                if (!silent) listError = e.message
            } finally {
                refreshing = false
            }
            runCatching { api.folders() }.onSuccess { folders = it }
            runCatching { api.labels() }.onSuccess { labels = it }
        }
    }

    fun loadMore() {
        val cursor = nextCursor ?: return
        if (listLoading) return
        listLoading = true
        viewModelScope.launch {
            try {
                val page = api.threads(listQuery(cursor))
                val seen = threads.map { it.threadId }.toHashSet()
                threads = threads + page.items.filter { it.threadId !in seen }
                nextCursor = page.nextCursor
            } catch (e: Exception) {
                toast(e.message ?: "Couldn't load more")
            } finally {
                listLoading = false
            }
        }
    }

    /* ───────────── Actions ───────────── */

    private val removesFromList = setOf("archive", "trash", "delete", "spam", "not_spam", "move")

    fun threadAction(threadIds: List<String>, action: String, folderId: String? = null, labelId: String? = null, undoable: Boolean = true, category: String? = null) {
        val before = threads
        threads = when {
            action in removesFromList -> threads.filterNot { it.threadId in threadIds }
            action == "categorize" && this.category != null && category != this.category -> threads.filterNot { it.threadId in threadIds }
            action == "read" -> threads.map { if (it.threadId in threadIds) it.copy(unreadCount = 0) else it }
            action == "unread" -> threads.map { if (it.threadId in threadIds) it.copy(unreadCount = maxOf(1, it.unreadCount)) else it }
            action == "flag" -> threads.map { if (it.threadId in threadIds) it.copy(flagged = true) else it }
            action == "unflag" -> threads.map { if (it.threadId in threadIds) it.copy(flagged = false) else it }
            else -> threads
        }
        viewModelScope.launch {
            try {
                api.act(ActionRequest(action = action, threadIds = threadIds, folderId = folderId, labelId = labelId, category = category))
                val label = when (action) {
                    "archive" -> "Archived"
                    "trash" -> "Moved to Trash"
                    "delete" -> "Deleted permanently"
                    "spam" -> "Marked as junk"
                    "not_spam" -> "Moved to Inbox"
                    "move" -> "Moved"
                    "label" -> "Label added"
                    "unlabel" -> "Label removed"
                    "categorize" -> "Category changed"
                    "read" -> if (threadIds.size > 1) "Marked as read" else null
                    "unread" -> if (threadIds.size > 1) "Marked as unread" else null
                    else -> null
                }
                if (label != null) toast(label)
                refresh(silent = true)
            } catch (e: Exception) {
                threads = before
                toast(e.message ?: "That didn't work")
            }
        }
    }

    /**
     * Pin, snooze or set a flag due date on conversations (POST /organize/threads/state). The list changes at once:
     * snoozing takes a conversation out of view until the time comes; pinning moves it to the top on the next load.
     */
    fun setThreadState(
        threadIds: List<String>,
        pinned: Boolean? = null,
        snoozeUntil: Long? = null,
        unsnooze: Boolean = false,
        dueAt: Long? = null,
        clearDue: Boolean = false,
        message: String? = null,
    ) {
        if (threadIds.isEmpty()) return
        val before = threads
        val inSnoozed = (mailbox as? Mailbox.Unified)?.box == "snoozed"
        threads = threads.mapNotNull { t ->
            if (t.threadId !in threadIds) return@mapNotNull t
            if (snoozeUntil != null && !inSnoozed) return@mapNotNull null
            if (unsnooze && inSnoozed) return@mapNotNull null
            val st = t.state ?: com.auramail.app.data.ThreadState()
            t.copy(state = st.copy(
                pinned = pinned ?: st.pinned,
                snoozedUntil = if (unsnooze) null else snoozeUntil ?: st.snoozedUntil,
                dueAt = if (clearDue) null else dueAt ?: st.dueAt,
            ))
        }
        viewModelScope.launch {
            try {
                api.patchThreadState(threadIds, pinned = pinned, snoozedUntil = snoozeUntil, clearSnooze = unsnooze, dueAt = dueAt, clearDue = clearDue)
                if (message != null) toast(message)
                refresh(silent = true)
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                threads = before
                toast(e.message ?: "That didn't work")
            }
        }
    }

    /**
     * Runs a quick step's actions in order on conversations, as Outlook does (web: organize/quickSteps.ts).
     * Reply / reply all / forward open the composer for the first conversation, after the other actions.
     */
    fun runQuickStep(step: com.auramail.app.data.QuickStep, threadIds: List<String>, onLeave: (() -> Unit)? = null) {
        if (threadIds.isEmpty()) return
        viewModelScope.launch {
            var compose: ComposeDraft? = null
            var left = false
            try {
                for (a in step.actions) {
                    val type = a.str("type") ?: continue
                    when (type) {
                        "read", "unread", "flag", "unflag" -> api.act(ActionRequest(action = type, threadIds = threadIds))
                        "archive", "trash", "spam" -> { api.act(ActionRequest(action = type, threadIds = threadIds)); left = true }
                        "move" -> {
                            val folder = folder(a.str("folderId")) ?: continue
                            val same = threads.filter { it.threadId in threadIds && (it.accountIds.ifEmpty { listOf(it.latest.accountId) }).contains(folder.accountId) }
                                .map { it.threadId }.ifEmpty { threadIds }
                            api.act(ActionRequest(action = "move", threadIds = same, folderId = folder.id)); left = true
                        }
                        "categorize" -> api.act(ActionRequest(action = "categorize", threadIds = threadIds, category = a.str("category")))
                        "label" -> api.act(ActionRequest(action = "label", threadIds = threadIds, labelId = a.str("labelId")))
                        "pin" -> api.patchThreadState(threadIds, pinned = true)
                        "snooze" -> {
                            val hours = a.str("hours")?.toDoubleOrNull() ?: continue
                            api.patchThreadState(threadIds, snoozedUntil = System.currentTimeMillis() + (hours * 3_600_000).toLong()); left = true
                        }
                        "reply", "replyAll", "forward" -> {
                            val thread = api.thread(threadIds.first())
                            val msg = thread.messages.lastOrNull { !it.isOutgoing && !it.isDraft } ?: thread.messages.lastOrNull() ?: continue
                            val d = com.auramail.app.ui.mail.replyDraft(this@MainViewModel, msg, type)
                            compose = if (type == "forward") d.copy(to = listOfNotNull(a.str("to")?.let { Address("", it) })) else d
                        }
                    }
                }
                toast("${step.name} done")
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                toast("${step.name} didn’t finish: ${e.message ?: "error"}")
            } finally {
                refresh(silent = true)
            }
            if (left) onLeave?.invoke()
            compose?.let { navigate(Route.Compose(it)) }
        }
    }

    /** Applies [setThreadState] to the selected conversations and leaves selection mode. */
    fun bulkState(pinned: Boolean? = null, snoozeUntil: Long? = null, message: String? = null) {
        val ids = selected.toList()
        selected.clear()
        setThreadState(ids, pinned = pinned, snoozeUntil = snoozeUntil, message = message)
    }

    /**
     * Saves a deep-partial settings patch (PUT /api/settings). The change is applied locally first so the app
     * re-themes instantly; if the server refuses it, the previous settings come back and the reason is shown.
     */
    fun updateSetting(patch: JsonElement) {
        val before = settings
        runCatching {
            val merged = deepMerge(AppJson.encodeToJsonElement(UserSettings.serializer(), before).jsonObject, patch.jsonObject)
            settings = AppJson.decodeFromJsonElement(UserSettings.serializer(), merged)
        }
        viewModelScope.launch {
            try {
                settings = api.updateSettings(patch)
            } catch (e: Exception) {
                settings = before
                toast(e.message ?: "Couldn't save setting")
            }
        }
    }

    /** `patch("appearance") { put("mode", "dark") }` */
    fun patch(section: String, build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) =
        updateSetting(buildJsonObject { putJsonObject(section, build) })

    val isAdmin: Boolean get() = user?.role == "admin"

    fun replaceUser(u: User) {
        user = u
    }

    /* ───────────── Sidebar favourites (settings.sidebar.favorites) ───────────── */

    val favorites: List<FavoriteItem> get() = settings.sidebar.favorites

    fun isFavorite(item: FavoriteItem) = favorites.any { it.key == item.key }

    fun saveFavorites(next: List<FavoriteItem>) {
        updateSetting(buildJsonObject {
            putJsonObject("sidebar") { put("favorites", AppJson.encodeToJsonElement(ListSerializer(FavoriteItem.serializer()), next)) }
        })
    }

    fun toggleFavorite(item: FavoriteItem) =
        saveFavorites(if (isFavorite(item)) favorites.filterNot { it.key == item.key } else favorites + item)

    fun reloadAccounts() = viewModelScope.launch { runCatching { api.accounts() }.onSuccess { accounts = it.sortedBy { a -> a.sortOrder } } }
    fun reloadFolders() = viewModelScope.launch { runCatching { api.folders() }.onSuccess { folders = it } }
    fun reloadLabels() = viewModelScope.launch { runCatching { api.labels() }.onSuccess { labels = it } }
    fun reloadSignatures() = viewModelScope.launch { runCatching { api.signatures() }.onSuccess { signatures = it } }

    fun setAccountsLocal(list: List<Account>) {
        accounts = list.sortedBy { it.sortOrder }
    }

    fun setLabelsLocal(list: List<Label>) {
        labels = list.sortedBy { it.sortOrder }
    }

    /** Runs a server call, showing its error as a toast. */
    fun launch(errorPrefix: String? = null, block: suspend () -> Unit) {
        viewModelScope.launch {
            try {
                block()
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                toast(listOfNotNull(errorPrefix, e.message).joinToString(": ").ifBlank { "That didn't work" })
            }
        }
    }

    /* ───────────── Sending with undo ───────────── */

    fun send(req: SendRequest, onFailed: (String) -> Unit, onQueued: () -> Unit) {
        viewModelScope.launch {
            try {
                val res = api.sendMail(req)
                onQueued()
                if (req.sendAt != null) {
                    toastAction("Scheduled for ${com.auramail.app.ui.common.longDate(req.sendAt)}", "Outbox") { navigate(Route.Outbox) }
                    return@launch
                }
                if (res.undoSeconds > 0) {
                    _messages.tryEmit(UiMessage("Sending…", "Undo") { cancelSend(res.outboxId) })
                } else {
                    toast("Sent")
                }
                delay((res.undoSeconds + 2) * 1000L)
                refresh(silent = true)
            } catch (e: Exception) {
                onFailed(e.message ?: "Couldn't send")
            }
        }
    }

    private fun cancelSend(outboxId: String) {
        viewModelScope.launch {
            try {
                val res = api.cancelSend(outboxId)
                val r = res.request
                if (res.ok && r != null) {
                    navigate(
                        Route.Compose(
                            ComposeDraft(
                                mode = r.mode, accountId = r.accountId, to = r.to, cc = r.cc, bcc = r.bcc,
                                subject = r.subject, relatedMessageId = r.relatedMessageId, rawHtml = r.html,
                                draftId = r.draftId, replacesMessageId = r.replacesMessageId,
                                carried = r.attachments,
                                encrypt = r.encrypt, sign = r.sign,
                            ),
                        ),
                    )
                    toast("Sending cancelled")
                } else {
                    toast(res.reason ?: "Too late — the email was already sent")
                }
            } catch (e: Exception) {
                toast(e.message ?: "Couldn't cancel")
            }
        }
    }

    /* ───────────── Navigation & messages ───────────── */

    fun navigate(route: Route) {
        backStack.add(route)
    }

    /** Opens a top-level area. Back from any area returns to Mail. */
    fun openArea(route: Route) {
        backStack.clear()
        backStack.add(Route.Mail)
        if (route != Route.Mail) backStack.add(route)
    }

    /** Pops back to (and including) the first route matching [predicate], e.g. after saving an editor. */
    fun backTo(predicate: (Route) -> Boolean) {
        while (backStack.size > 1 && !predicate(backStack.last())) backStack.removeAt(backStack.lastIndex)
    }

    fun back(): Boolean {
        if (backStack.size <= 1) return false
        backStack.removeAt(backStack.lastIndex)
        return true
    }

    fun toast(text: String) {
        _messages.tryEmit(UiMessage(text))
    }

    fun toastAction(text: String, label: String, action: () -> Unit) {
        _messages.tryEmit(UiMessage(text, label, action))
    }

    fun folder(id: String?) = folders.firstOrNull { it.id == id }
    fun account(id: String?) = accounts.firstOrNull { it.id == id }
    fun label(id: String?) = labels.firstOrNull { it.id == id }
    val ownAddresses: Set<String> get() = accounts.map { it.email.lowercase() }.toSet()

    fun mailboxTitle(box: Mailbox = mailbox): String = when (box) {
        is Mailbox.Unified -> UNIFIED.firstOrNull { it.first == box.box }?.second ?: box.box
        is Mailbox.AccountBox -> account(box.accountId)?.let { it.displayName.ifBlank { it.email } } ?: "Account"
        is Mailbox.FolderBox -> folder(box.folderId)?.name ?: "Folder"
        is Mailbox.LabelBox -> label(box.labelId)?.name ?: "Label"
    }

    /* ───────────── Realtime ───────────── */

    private fun onRealtime(e: com.auramail.app.data.RealtimeEvent) {
        when (e.type) {
            "mail:new" -> {
                val m = e.messages.firstOrNull()
                if (m != null) {
                    val who = m.from.display
                    val text = if (e.messages.size > 1) "${e.messages.size} new emails" else "New email from $who"
                    _messages.tryEmit(UiMessage(text, "Open") { navigate(Route.Thread(m.threadId, m.subject)) })
                }
                debouncedRefresh()
            }
            "mail:updated" -> debouncedRefresh()
            "folders:updated" -> viewModelScope.launch { runCatching { api.folders() }.onSuccess { folders = it } }
            "accounts:updated" -> viewModelScope.launch { runCatching { api.accounts() }.onSuccess { accounts = it.sortedBy { a -> a.sortOrder } } }
            "labels:updated" -> viewModelScope.launch { runCatching { api.labels() }.onSuccess { labels = it } }
            "settings:updated" -> e.settings?.let { settings = it }
            "status:updated" -> e.status?.let { liveStatus[it.accountId] = it }
            "sync:progress" -> e.accountId?.let { id ->
                liveStatus[id]?.let { st ->
                    liveStatus[id] = st.copy(sync = st.sync.copy(inProgress = (e.done ?: 0) < (e.total ?: 0), progress = com.auramail.app.data.SyncProgress(e.done ?: 0, e.total ?: 0, e.folder ?: "")))
                }
            }
            "notification:new" -> e.notification?.let { raw ->
                notificationEvents++
                reloadNotificationCount()
                val n = runCatching { AppJson.decodeFromJsonElement(com.auramail.app.data.AppNotification.serializer(), raw) }.getOrNull() ?: return@let
                // System alert while the app runs in the background (or when the user wants alerts even while open).
                val wanted = settings.notifications.enabled && (!inForeground || settings.notifications.showWhileOpen && n.type == "send_failed")
                if (wanted) com.auramail.app.push.Notifier.show(getApplication(), n, viaPush = false)
            }
        }
    }

    private fun debouncedRefresh() {
        refreshDebounce?.cancel()
        refreshDebounce = viewModelScope.launch {
            delay(700)
            refresh(silent = true)
        }
    }

    override fun onCleared() {
        realtime.stop()
    }

    /** Screenshot/unit tests only: put the app in a signed-in state with fake data, without any network. */
    internal fun seedForTest(
        user: User,
        settings: UserSettings = UserSettings(),
        accounts: List<Account> = emptyList(),
        folders: List<Folder> = emptyList(),
        labels: List<Label> = emptyList(),
        signatures: List<Signature> = emptyList(),
        threads: List<ThreadSummary> = emptyList(),
        route: Route = Route.Mail,
        phase: Phase = Phase.SignedIn,
    ) {
        this.user = user
        this.settings = settings
        this.accounts = accounts
        this.folders = folders
        this.labels = labels
        this.signatures = signatures
        this.threads = threads
        this.total = threads.size
        this.listLoading = false
        this.phase = phase
        backStack.clear()
        backStack.add(Route.Mail)
        if (route != Route.Mail) backStack.add(route)
    }

    companion object {
        /** Tests turn this off so constructing the ViewModel never touches the network. */
        @Volatile
        var autoBoot = true

        const val BACKGROUND_LIVE_MS = 10 * 60_000L

        val UNIFIED = listOf(
            "inbox" to "Inbox",
            "unread" to "Unread",
            "flagged" to "Flagged",
            "sent" to "Sent",
            "drafts" to "Drafts",
            "archive" to "Archive",
            "junk" to "Junk",
            "trash" to "Trash",
            "all" to "All mail",
            "snoozed" to "Snoozed",
        )
    }
}
