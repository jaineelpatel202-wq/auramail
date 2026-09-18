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
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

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
    /** Set when the draft is the exact HTML of a cancelled send (undo). */
    val rawHtml: String? = null,
)

/** Top-level areas of the app (drawer destinations). Mail, Dashboard and Settings are built; the rest arrive in a later update. */
enum class AppArea(val title: String, val blurb: String) {
    Mail("Mail", "All your inboxes in one place."),
    Dashboard("Dashboard", "Your week in mail: who writes to you, when, and how it compares with last week."),
    Ask("Ask AI", "Ask questions about your email and get answers with the messages they came from."),
    Contacts("Contacts", "Everyone you email with, grouped by domain, with notes and favourites."),
    Notifications("Notifications", "New-mail alerts, calendar suggestions and delivery problems in one list."),
    Status("Status", "Live connection health for every linked account: IMAP, SMTP and sync progress."),
    Settings("Settings", "Accounts, appearance, filters, signatures and everything else."),
}

/** Settings sections (one file each under ui/settings). */
enum class SettingsId { Profile, Accounts, Signatures, Filters, Labels, Favorites, Reading, Sending, Sync, Appearance, Notifications, Ai, Spam, Integrations, Privacy, Security, Users, Data }

sealed interface Route {
    data object Mail : Route
    data class Thread(val threadId: String, val subject: String) : Route
    data class Compose(val draft: ComposeDraft) : Route
    data class Search(val query: String = "") : Route
    data class Attachment(val messageId: String, val meta: AttachmentMeta) : Route
    data object Dashboard : Route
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

    suspend fun login(email: String, password: String) {
        val u = api.login(email, password)
        enter(u)
    }

    private fun enter(u: User) {
        user = u
        backStack.clear()
        backStack.add(Route.Mail)
        phase = Phase.SignedIn
        realtime.start(viewModelScope)
        loadChrome()
        reloadList()
    }

    fun logout() {
        viewModelScope.launch {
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
    }

    /** Called when the app returns to the foreground: nothing is kept, so re-ask the server. */
    fun onForeground() {
        if (phase != Phase.SignedIn) return
        if (appLock && backgroundedAt > 0 && System.currentTimeMillis() - backgroundedAt >= lockAfterMinutes * 60_000L) locked = true
        realtime.start(viewModelScope)
        loadChrome()
        refresh(silent = true)
    }

    fun onBackground() {
        backgroundedAt = System.currentTimeMillis()
        realtime.stop()
    }

    /* ───────────── Message list ───────────── */

    fun open(box: Mailbox) {
        mailbox = box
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

    fun threadAction(threadIds: List<String>, action: String, folderId: String? = null, labelId: String? = null, undoable: Boolean = true) {
        val before = threads
        threads = when {
            action in removesFromList -> threads.filterNot { it.threadId in threadIds }
            action == "read" -> threads.map { if (it.threadId in threadIds) it.copy(unreadCount = 0) else it }
            action == "unread" -> threads.map { if (it.threadId in threadIds) it.copy(unreadCount = maxOf(1, it.unreadCount)) else it }
            action == "flag" -> threads.map { if (it.threadId in threadIds) it.copy(flagged = true) else it }
            action == "unflag" -> threads.map { if (it.threadId in threadIds) it.copy(flagged = false) else it }
            else -> threads
        }
        viewModelScope.launch {
            try {
                api.act(ActionRequest(action = action, threadIds = threadIds, folderId = folderId, labelId = labelId))
                val label = when (action) {
                    "archive" -> "Archived"
                    "trash" -> "Moved to Trash"
                    "delete" -> "Deleted permanently"
                    "spam" -> "Marked as junk"
                    "not_spam" -> "Moved to Inbox"
                    "move" -> "Moved"
                    "label" -> "Label added"
                    "unlabel" -> "Label removed"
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
        )
    }
}
