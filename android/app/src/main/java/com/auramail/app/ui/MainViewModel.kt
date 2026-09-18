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
import kotlinx.serialization.json.JsonElement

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

sealed interface Route {
    data object Mail : Route
    data class Thread(val threadId: String, val subject: String) : Route
    data class Compose(val draft: ComposeDraft) : Route
    data object Search : Route
    data object Settings : Route
    data class Attachment(val messageId: String, val meta: AttachmentMeta) : Route
}

enum class Phase { Loading, SignedOut, SignedIn }

data class UiMessage(val text: String, val actionLabel: String? = null, val action: (() -> Unit)? = null)

class MainViewModel(app: Application) : AndroidViewModel(app) {
    val api = (app as AuraMailApp).api
    private val realtime = (app as AuraMailApp).realtime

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

    val backStack = mutableStateListOf<Route>(Route.Mail)
    val current: Route get() = backStack.last()

    private val _messages = MutableSharedFlow<UiMessage>(extraBufferCapacity = 8)
    val messages = _messages.asSharedFlow()

    private var listJob: Job? = null
    private var refreshDebounce: Job? = null

    init {
        viewModelScope.launch { api.unauthorized.collect { if (phase == Phase.SignedIn) signedOut("Your session ended. Please sign in again.") } }
        viewModelScope.launch { realtime.events.collect { onRealtime(it) } }
        boot()
    }

    fun boot() {
        phase = Phase.Loading
        bootError = null
        viewModelScope.launch {
            if (!api.hasSession) {
                phase = Phase.SignedOut
                return@launch
            }
            try {
                val state = api.authState()
                if (state.user == null) {
                    api.clearSession()
                    phase = Phase.SignedOut
                } else {
                    enter(state.user)
                }
            } catch (e: Exception) {
                bootError = e.message ?: "Can't reach the server"
            }
        }
    }

    suspend fun login(email: String, password: String) {
        val u = api.login(email, password)
        enter(u)
    }

    private suspend fun enter(u: User) {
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
        realtime.start(viewModelScope)
        loadChrome()
        refresh(silent = true)
    }

    fun onBackground() = realtime.stop()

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

    fun updateSetting(patch: JsonElement) {
        viewModelScope.launch {
            try {
                settings = api.updateSettings(patch)
            } catch (e: Exception) {
                toast(e.message ?: "Couldn't save setting")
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

    fun back(): Boolean {
        if (backStack.size <= 1) return false
        backStack.removeAt(backStack.lastIndex)
        return true
    }

    fun toast(text: String) {
        _messages.tryEmit(UiMessage(text))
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

    companion object {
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
