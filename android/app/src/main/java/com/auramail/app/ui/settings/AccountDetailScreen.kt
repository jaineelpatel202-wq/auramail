package com.auramail.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Cable
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Account
import com.auramail.app.data.ConnectionTestResult
import com.auramail.app.data.Folder
import com.auramail.app.data.createFolder
import com.auramail.app.data.deleteAccount
import com.auramail.app.data.deleteFolder
import com.auramail.app.data.patchAccount
import com.auramail.app.data.renameFolder
import com.auramail.app.data.statuses
import com.auramail.app.data.syncAccount
import com.auramail.app.data.testConnection
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.TextPromptDialog
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.shell.folderIcon
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Composable
fun AccountDetailScreen(vm: MainViewModel, accountId: String) {
    val account = vm.account(accountId)
    var tab by rememberSaveable { mutableStateOf("general") }
    val statuses = rememberLoaded { vm.api.statuses() }
    val signIn = rememberMailboxSignIn(vm)
    if (account == null) {
        SettingsPage(vm, SettingsId.Accounts, title = "Account", description = null) {
            GlassCard { EmptyState(Icons.Outlined.Info, "This account was removed", message = "Go back to see your linked accounts.") }
        }
        return
    }
    val status = statuses.data?.firstOrNull { it.accountId == accountId }
    val folders = vm.folders.filter { it.accountId == accountId }

    /** PATCH /accounts/:id and replace the account locally. */
    suspend fun update(body: JsonObject): Account {
        val next = vm.api.patchAccount(accountId, body)
        vm.setAccountsLocal(vm.accounts.map { if (it.id == next.id) next else it })
        statuses.reload()
        return next
    }

    SettingsPage(vm, SettingsId.Accounts, title = account.title, description = null) {
        GlassCard {
            Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                AccountAvatar(account.title, account.color, 52.dp)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(account.title, style = MaterialTheme.typography.titleMedium, color = Aura.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(account.email, style = MaterialTheme.typography.bodyMedium, color = Aura.colors.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.size(4.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        AuraBadge(PROVIDER_NAMES[account.provider] ?: account.provider.ifBlank { "IMAP" })
                        AccountStatusPill(status, account.syncEnabled)
                        if (account.needsReconnect) NeedsReconnectBadge()
                    }
                }
            }
            val view = describeStatus(status, account.syncEnabled)
            if (view.detail != null && (view.tone == Tone.Danger || view.tone == Tone.Warning)) {
                Text(view.detail, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp), style = MaterialTheme.typography.bodySmall, color = Aura.colors.danger)
            }
        }
        // A mailbox signed in with Google/Microsoft has no password to manage — say so, and keep Reconnect in reach.
        if (account.oauthProvider != null) OAuthAccountPanel(signIn, account)
        SegmentedControl(listOf("general" to "General", "servers" to "Servers", "folders" to "Folders (${folders.size})"), tab, { tab = it })
        when (tab) {
            "general" -> GeneralTab(vm, account, ::update)
            "servers" -> ServersTab(vm, account, ::update)
            else -> FolderTree(vm, account, folders)
        }
    }
}

@Composable
private fun GeneralTab(vm: MainViewModel, account: Account, update: suspend (JsonObject) -> Account) {
    var syncing by remember { mutableStateOf(false) }
    var testing by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<ConnectionTestResult?>(null) }
    var testError by remember { mutableStateOf<String?>(null) }
    var confirmRemove by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    val sentMode = SAVE_TO_SENT.firstOrNull { it.first == account.saveCopyToSent } ?: SAVE_TO_SENT[0]

    fun save(what: String, body: JsonObject) = vm.launch("Couldn’t update $what") { update(body) }

    GlassGroup {
        Column(Modifier.padding(16.dp)) {
            AutosaveField("Display name", account.displayName, account.email, "The sender name people see.") { save("display name", buildJsonObject { put("displayName", it) }) }
        }
        Hairline()
        SettingRow("Color", subtitle = "Marks this account’s mail in unified views.", stacked = true) {
            AccountColorPicker(account.color) { color ->
                vm.setAccountsLocal(vm.accounts.map { if (it.id == account.id) it.copy(color = color) else it })
                save("color", buildJsonObject { put("color", color) })
            }
        }
        Hairline()
        ToggleRow("Sync this account", account.syncEnabled, { v -> save("sync", buildJsonObject { put("syncEnabled", v) }) }, subtitle = if (account.syncEnabled) "New mail arrives automatically." else "Paused — no new mail is downloaded.", icon = Icons.Outlined.Sync)
        Hairline()
        SettingRow("Download mail from", subtitle = "How far back AuraMail keeps a synced copy.", stacked = true) {
            val opts = (if (SYNC_WINDOWS.none { it.first == account.syncDays }) listOf(account.syncDays to "Last ${account.syncDays} days") else emptyList()) + SYNC_WINDOWS
            SelectField(opts, account.syncDays, { v -> save("sync window", buildJsonObject { put("syncDays", v) }) })
        }
        Hairline()
        SettingRow("Save a copy to Sent", subtitle = sentMode.third, stacked = true) {
            SelectField(SAVE_TO_SENT.map { it.first to it.second }, account.saveCopyToSent, { v -> save("Sent copies", buildJsonObject { put("saveCopyToSent", v) }) })
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        AuraButton("Sync now", {
            syncing = true
            vm.launch("Couldn’t start sync") {
                try {
                    vm.api.syncAccount(account.id)
                    vm.toast("Sync started · ${account.email}")
                } finally {
                    syncing = false
                }
            }
        }, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.Sync, loading = syncing, enabled = account.syncEnabled)
        AuraButton("Test connection", {
            testing = true; result = null; testError = null
            vm.launch {
                try {
                    result = vm.api.testConnection(buildJsonObject { put("accountId", account.id) })
                } catch (e: Exception) {
                    testError = e.message ?: "Test failed"
                } finally {
                    testing = false
                }
            }
        }, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.Cable, loading = testing)
    }
    if (testing || result != null || testError != null) ConnectionChecks(testing, result, testError, account.imap.host, account.smtp.host)
    AuraButton("Remove account", { confirmRemove = true }, Modifier.fillMaxWidth(), kind = ButtonKind.DangerGhost, icon = Icons.Outlined.Delete)

    if (confirmRemove) {
        ConfirmDialog(
            title = "Remove ${account.email}?",
            message = "AuraMail disconnects this account and deletes its downloaded mail, folders and account-specific signatures and filters from this app. Mail on the server is not touched — you can add the account again later.",
            confirmLabel = "Remove account",
            danger = true,
            busy = removing,
            onDismiss = { confirmRemove = false },
            onConfirm = {
                removing = true
                vm.launch("Couldn’t remove the account") {
                    try {
                        vm.api.deleteAccount(account.id)
                        vm.toast("Account removed · ${account.email}")
                        confirmRemove = false
                        vm.back()
                        vm.loadChrome()
                        vm.refresh(silent = true)
                    } finally {
                        removing = false
                    }
                }
            },
        )
    }
}

private fun endpointJson(d: EndpointDraft): JsonObject = buildJsonObject {
    put("host", d.host.trim())
    put("port", d.port)
    put("secure", d.secure)
    put("user", d.user.trim())
    if (d.password.isNotEmpty()) put("password", d.password)
}

/** Servers for an OAuth mailbox: read-only, because the provider — not the user — decides them and there is no password. */
@Composable
private fun OAuthServersTab(vm: MainViewModel, account: Account) {
    val c = Aura.colors
    var testing by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<ConnectionTestResult?>(null) }
    var testError by remember { mutableStateOf<String?>(null) }
    GlassGroup {
        listOf(
            "Incoming mail (IMAP)" to account.imap,
            "Outgoing mail (SMTP)" to account.smtp,
        ).forEachIndexed { i, (title, endpoint) ->
            if (i > 0) Hairline()
            SettingRow(
                title,
                subtitle = "${endpoint.host}:${endpoint.port} · ${if (endpoint.secure) "SSL/TLS" else "STARTTLS"} · ${endpoint.user}",
            )
        }
    }
    Text(
        "These are set by ${account.oauthLabel} when you sign in, and AuraMail connects with an access token instead of a password.",
        Modifier.padding(horizontal = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.text2,
    )
    if (testing || result != null || testError != null) ConnectionChecks(testing, result, testError, account.imap.host, account.smtp.host)
    AuraButton("Test connection", {
        testing = true; result = null; testError = null
        vm.launch {
            try {
                result = vm.api.testConnection(buildJsonObject { put("accountId", account.id) })
            } catch (e: Exception) {
                testError = e.message ?: "Test failed"
            } finally {
                testing = false
            }
        }
    }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.Outlined.Cable, loading = testing)
}

@Composable
private fun ServersTab(vm: MainViewModel, account: Account, update: suspend (JsonObject) -> Account) {
    if (account.oauthProvider != null) {
        OAuthServersTab(vm, account)
        return
    }
    var imap by remember(account.imap) { mutableStateOf(EndpointDraft.of(account.imap)) }
    var smtp by remember(account.smtp) { mutableStateOf(EndpointDraft.of(account.smtp)) }
    var saving by remember { mutableStateOf(false) }
    var testing by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<ConnectionTestResult?>(null) }
    var testError by remember { mutableStateOf<String?>(null) }
    fun diff(d: EndpointDraft, e: com.auramail.app.data.ServerEndpoint) = d.host != e.host || d.port != e.port || d.secure != e.secure || d.user != e.user || d.password.isNotEmpty()
    fun redirected(d: EndpointDraft, e: com.auramail.app.data.ServerEndpoint) = !d.host.trim().equals(e.host, true) || d.port != e.port || d.secure != e.secure || d.user.trim() != e.user
    fun hint(d: EndpointDraft, e: com.auramail.app.data.ServerEndpoint) = if (redirected(d, e)) "Required to change these settings" else "Unchanged — type to replace"
    val dirty = diff(imap, account.imap) || diff(smtp, account.smtp)

    GlassCard {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
            EndpointFields("imap", imap, { imap = it }, passwordPlaceholder = hint(imap, account.imap))
            Hairline(start = 0.dp)
            EndpointFields("smtp", smtp, { smtp = it }, passwordPlaceholder = hint(smtp, account.smtp))
        }
    }
    Text(
        "Passwords are write-only: leave them blank to keep the stored ones. Changing a server, port, security or username needs that password again.",
        Modifier.padding(horizontal = 6.dp), style = MaterialTheme.typography.bodySmall, color = Aura.colors.text2,
    )
    if (testing || result != null || testError != null) ConnectionChecks(testing, result, testError, imap.host, smtp.host)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        AuraButton(if (dirty) "Test these settings" else "Test connection", {
            testing = true; result = null; testError = null
            vm.launch {
                try {
                    result = vm.api.testConnection(buildJsonObject {
                        put("accountId", account.id)
                        put("imap", endpointJson(imap))
                        put("smtp", endpointJson(smtp))
                    })
                } catch (e: Exception) {
                    testError = e.message ?: "Test failed"
                } finally {
                    testing = false
                }
            }
        }, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.Cable, loading = testing)
        if (dirty) {
            AuraButton("Save & reconnect", {
                if (imap.host.isBlank() || smtp.host.isBlank()) {
                    vm.toast("Server names can’t be empty"); return@AuraButton
                }
                saving = true
                vm.launch("Couldn’t update server settings") {
                    try {
                        val next = update(buildJsonObject {
                            put("imap", endpointJson(imap))
                            put("smtp", endpointJson(smtp))
                        })
                        imap = EndpointDraft.of(next.imap); smtp = EndpointDraft.of(next.smtp)
                        vm.toast("Server settings saved — reconnecting…")
                    } finally {
                        saving = false
                    }
                }
            }, Modifier.weight(1f), loading = saving)
        }
    }
    if (dirty) AuraButton("Discard changes", { imap = EndpointDraft.of(account.imap); smtp = EndpointDraft.of(account.smtp); result = null; testError = null }, Modifier.fillMaxWidth(), kind = ButtonKind.Ghost, small = true)
}

/* ───────── Folder tree (web: FolderTree.tsx) ───────── */

private sealed interface FolderEdit {
    data class Create(val parent: Folder?) : FolderEdit
    data class Rename(val folder: Folder) : FolderEdit
    data class Delete(val folder: Folder) : FolderEdit
}

private val SPECIAL_LABELS = mapOf("inbox" to "Inbox", "sent" to "Sent", "drafts" to "Drafts", "trash" to "Trash", "junk" to "Junk", "archive" to "Archive", "all" to "All mail", "flagged" to "Starred")

@Composable
private fun FolderTree(vm: MainViewModel, account: Account, folders: List<Folder>) {
    val c = Aura.colors
    var edit by remember { mutableStateOf<FolderEdit?>(null) }
    var busy by remember { mutableStateOf(false) }
    val delimiter = folders.firstOrNull()?.delimiter?.ifBlank { "/" } ?: "/"
    // Server order is already depth-first; keep it and indent by depth.
    val collapsed = remember { androidx.compose.runtime.mutableStateMapOf<String, Boolean>() }
    val hasChildren = folders.map { it.parentId }.toSet()
    fun hidden(f: Folder): Boolean {
        var p = f.parentId
        while (p != null) {
            if (collapsed[p] == true) return true
            p = folders.firstOrNull { it.id == p }?.parentId
        }
        return false
    }
    fun validate(name: String): String? = when {
        name.isBlank() -> "Enter a folder name"
        delimiter.isNotEmpty() && name.contains(delimiter) -> "Folder names can’t contain “$delimiter”"
        else -> null
    }

    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("${folders.size} folder${if (folders.size == 1) "" else "s"} on the server · unread / total", Modifier.weight(1f).padding(start = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.text2)
        AuraButton("New folder", { edit = FolderEdit.Create(null) }, kind = ButtonKind.Ghost, icon = Icons.Outlined.CreateNewFolder, small = true)
    }
    GlassCard {
        if (folders.isEmpty()) EmptyState(Icons.Outlined.Folder, "No folders yet", message = "Folders appear here after the first sync finishes.")
        folders.filterNot { hidden(it) }.forEachIndexed { i, f ->
            if (i > 0) Hairline(start = (16 + f.depth * 18 + 30).dp)
            val special = f.specialUse
            val tag = special?.let { SPECIAL_LABELS[it] }?.takeIf { !it.equals(f.name, true) }
            Row(Modifier.fillMaxWidth().padding(start = (10 + f.depth * 18).dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                val parent = f.id in hasChildren
                val isCollapsed = collapsed[f.id] == true
                PlainIconButton(
                    if (parent && !isCollapsed) Icons.Outlined.FolderOpen else folderIcon(f),
                    if (parent) (if (isCollapsed) "Expand ${f.name}" else "Collapse ${f.name}") else f.name,
                    { if (parent) collapsed[f.id] = !isCollapsed },
                    size = 34.dp, iconSize = 19.dp, tint = if (special != null) c.accentText else c.text2,
                )
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(f.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (tag != null) AuraBadge(tag)
                        if (!f.selectable) AuraBadge("container")
                    }
                    Text(
                        (if (f.unreadCount > 0) "${f.unreadCount} unread · " else "") + (if (f.selectable) "${f.totalCount} total" else "no messages"),
                        style = MaterialTheme.typography.labelSmall, color = c.text2,
                    )
                }
                PlainIconButton(Icons.Outlined.CreateNewFolder, "New folder inside ${f.name}", { edit = FolderEdit.Create(f) }, size = 36.dp, iconSize = 18.dp)
                if (special == null) {
                    PlainIconButton(Icons.Outlined.Edit, "Rename ${f.name}", { edit = FolderEdit.Rename(f) }, size = 36.dp, iconSize = 18.dp)
                    PlainIconButton(Icons.Outlined.Delete, "Delete ${f.name}", { edit = FolderEdit.Delete(f) }, size = 36.dp, iconSize = 18.dp, tint = c.danger)
                }
            }
        }
    }
    Text(
        "System folders can’t be renamed or deleted. To move a folder, create it in the new place and move its mail there; your mail server doesn’t support moving folders from AuraMail.",
        Modifier.padding(horizontal = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.text2,
    )

    when (val e = edit) {
        is FolderEdit.Create -> TextPromptDialog(
            title = if (e.parent == null) "New folder" else "New folder in “${e.parent.name}”",
            label = "Folder name", initial = "", confirmLabel = "Create", placeholder = "e.g. Receipts", busy = busy, validate = ::validate,
            onDismiss = { edit = null },
            onConfirm = { name ->
                busy = true
                vm.launch("Couldn’t create the folder") {
                    try {
                        vm.api.createFolder(account.id, name, e.parent?.id)
                        e.parent?.let { collapsed[it.id] = false }
                        vm.reloadFolders()
                        vm.toast("Folder “$name” created")
                        edit = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
        is FolderEdit.Rename -> TextPromptDialog(
            title = "Rename folder", label = "Folder name", initial = e.folder.name, confirmLabel = "Rename", busy = busy, validate = ::validate,
            onDismiss = { edit = null },
            onConfirm = { name ->
                if (name == e.folder.name) { edit = null; return@TextPromptDialog }
                busy = true
                vm.launch("Couldn’t rename the folder") {
                    try {
                        vm.api.renameFolder(e.folder.id, name)
                        vm.reloadFolders()
                        edit = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
        is FolderEdit.Delete -> ConfirmDialog(
            title = "Delete “${e.folder.name}”?",
            message = "The folder and ${if (e.folder.totalCount > 0) "all ${e.folder.totalCount} messages in it" else "any messages in it"} will be deleted from the mail server. This can’t be undone.",
            confirmLabel = "Delete folder", danger = true, busy = busy,
            onDismiss = { edit = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t delete the folder") {
                    try {
                        vm.api.deleteFolder(e.folder.id)
                        vm.reloadFolders()
                        vm.toast("Folder “${e.folder.name}” deleted")
                        edit = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
        null -> Unit
    }
}
