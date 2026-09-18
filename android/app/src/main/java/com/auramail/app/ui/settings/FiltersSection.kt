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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ForwardToInbox
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.FilterAlt
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Account
import com.auramail.app.data.FilterCondition
import com.auramail.app.data.Folder
import com.auramail.app.data.MailFilter
import com.auramail.app.data.deleteFilter
import com.auramail.app.data.filters
import com.auramail.app.data.patchFilter
import com.auramail.app.data.reorderFilters
import com.auramail.app.data.runFilter
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraSwitch
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/* ───────── Vocabulary (web: filterText.tsx). Adding an action = one line here + its parameter UI in FilterEditorScreen. ───────── */

data class FieldMeta(val value: String, val label: String, val placeholder: String, val bool: Boolean = false)

val FILTER_FIELDS = listOf(
    FieldMeta("from", "Sender", "name@company.com or a name"),
    FieldMeta("sender_domain", "Sender domain", "acme-corp.com"),
    FieldMeta("to", "To", "team@company.com"),
    FieldMeta("cc", "Cc", "manager@company.com"),
    FieldMeta("any_recipient", "Any recipient", "list@company.com"),
    FieldMeta("subject", "Subject", "Invoice"),
    FieldMeta("body", "Body", "unsubscribe"),
    FieldMeta("has_attachment", "Has attachment", "", bool = true),
)
val TEXT_OPERATORS = listOf("contains" to "contains", "not_contains" to "doesn’t contain", "equals" to "is exactly", "starts_with" to "starts with", "ends_with" to "ends with", "matches_regex" to "matches pattern (regex)")
val BOOL_OPERATORS = listOf("is_true" to "yes", "is_false" to "no")
private val OPERATOR_LABEL = mapOf("contains" to "contains", "not_contains" to "doesn’t contain", "equals" to "is", "starts_with" to "starts with", "ends_with" to "ends with", "matches_regex" to "matches", "is_true" to "yes", "is_false" to "no")
val FILTER_ACTIONS = listOf("move" to "Move to folder", "forward" to "Forward to…", "mark_read" to "Mark as read", "flag" to "Flag", "categorize" to "Set category", "mark_spam" to "Mark as spam", "trash" to "Move to Trash", "no_notify" to "Don’t notify me")

/** Actions that may appear more than once (move: one per account; forward: up to 5 addresses). */
fun repeatableAction(type: String, allAccounts: Boolean) = type == "forward" || (type == "move" && allAccounts)
const val MAX_FORWARDS = 5
val MAIL_CATEGORIES = listOf("primary" to "Primary", "work" to "Work", "finance" to "Finance", "social" to "Social", "promotions" to "Promotions", "updates" to "Updates", "travel" to "Travel", "personal" to "Personal", "forums" to "Forums")

fun isBoolField(field: String) = field == "has_attachment"
fun fieldLabel(field: String) = FILTER_FIELDS.firstOrNull { it.value == field }?.label ?: field

fun conditionText(c: FilterCondition) =
    if (isBoolField(c.field)) (if (c.operator == "is_false") "has no attachment" else "has an attachment") else "${fieldLabel(c.field)} ${OPERATOR_LABEL[c.operator] ?: c.operator} “${c.value}”"

fun autoFilterName(conditions: List<FilterCondition>): String {
    val first = conditions.firstOrNull() ?: return "New filter"
    val base = if (isBoolField(first.field)) (if (first.operator == "is_false") "No attachment" else "Has attachment") else "${fieldLabel(first.field)} ${OPERATOR_LABEL[first.operator]} ${first.value}"
    val more = if (conditions.size > 1) " +${conditions.size - 1}" else ""
    return (if (base.length > 56) base.take(55) + "…" else base) + more
}

fun folderPath(f: Folder) = if (f.delimiter.isNotEmpty()) f.path.split(f.delimiter).joinToString(" / ") else f.path

/** “If sender contains acme-corp.com → Move to Clients / Acme · Mark as read” */
fun filterSentence(f: MailFilter, folders: List<Folder>, accounts: List<Account>, strong: SpanStyle): AnnotatedString = buildAnnotatedString {
    append("If ")
    f.conditions.forEachIndexed { i, c ->
        if (i > 0) append(if (f.matchType == "all") " and " else " or ")
        if (isBoolField(c.field)) withStyle(strong) { append(conditionText(c)) }
        else {
            append("${fieldLabel(c.field).lowercase()} ${OPERATOR_LABEL[c.operator] ?: c.operator} ")
            withStyle(strong) { append(c.value.ifBlank { "…" }) }
        }
    }
    append("  →  ")
    f.actions.forEachIndexed { i, a ->
        if (i > 0) append(" · ")
        when (a.type) {
            "move" -> {
                val folder = folders.firstOrNull { it.id == a.folderId }
                append("Move to ")
                if (folder != null) {
                    withStyle(strong) { append(folderPath(folder)) }
                    if (f.accountId == null) accounts.firstOrNull { it.id == folder.accountId }?.let { append(" (${it.email})") }
                } else append("a missing folder")
            }
            "forward" -> {
                append("Forward to ")
                withStyle(strong) { append(a.to?.ifBlank { "…" } ?: "…") }
            }
            "categorize" -> {
                append("Categorize as ")
                withStyle(strong) { append(MAIL_CATEGORIES.firstOrNull { it.first == a.category }?.second ?: a.category ?: "") }
            }
            else -> append(FILTER_ACTIONS.firstOrNull { it.first == a.type }?.second ?: a.type)
        }
    }
    if (f.stopProcessing) append(" · then stop")
}

@Composable
fun FiltersSection(vm: MainViewModel) {
    val c = Aura.colors
    val loaded = rememberLoaded { vm.api.filters() }
    var confirmRun by remember { mutableStateOf<MailFilter?>(null) }
    var confirmDelete by remember { mutableStateOf<MailFilter?>(null) }
    var busy by remember { mutableStateOf(false) }
    var reenable by remember { mutableStateOf<MailFilter?>(null) }
    var pwError by remember { mutableStateOf<String?>(null) }

    SettingsPage(vm, SettingsId.Filters, actions = {
        GlassIconButton(Icons.AutoMirrored.Outlined.ForwardToInbox, "Divert log", { vm.navigate(Route.DivertLog()) })
        GlassIconButton(Icons.Outlined.Add, "New filter", { vm.navigate(Route.FilterEditor(null)) })
    }) {
        Callout("Runs automatically during sync", "Every new message is checked against your enabled filters from top to bottom as it arrives. Use the arrows to change priority. To sort mail you already have, use Run now.", icon = Icons.Outlined.Bolt)
        LoadedContent(loaded, "filters") { list ->
            if (list.isEmpty()) {
                GlassCard {
                    EmptyState(
                        Icons.Outlined.FilterAlt, "No filters yet",
                        message = "For example: if the sender is billing@acme-corp.com, move it to Clients / Acme and mark it as read.",
                        actionLabel = "Create your first filter", actionIcon = Icons.Outlined.Add, onAction = { vm.navigate(Route.FilterEditor(null)) },
                    )
                }
                return@LoadedContent
            }
            fun reorder(from: Int, to: Int) {
                if (to !in list.indices) return
                val ids = list.map { it.id }.toMutableList()
                ids[from] = ids[to].also { ids[to] = ids[from] }
                loaded.data = ids.mapNotNull { id -> list.firstOrNull { it.id == id } }
                vm.launch("Couldn’t reorder filters") {
                    try {
                        loaded.data = vm.api.reorderFilters(ids)
                    } catch (e: Exception) {
                        loaded.reload(); throw e
                    }
                }
            }
            list.forEachIndexed { i, f ->
                val account = vm.account(f.accountId)
                GlassCard {
                    Row(
                        Modifier.fillMaxWidth().pressable(label = f.name, scaleDown = false) { vm.navigate(Route.FilterEditor(f)) }.padding(start = 14.dp, end = 10.dp, top = 14.dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        Box(Modifier.size(26.dp).clip(CircleShape).background(c.accentSoft), contentAlignment = Alignment.Center) {
                            Text("${i + 1}", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = c.accentText)
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(f.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                filterSentence(f, vm.folders, vm.accounts, SpanStyle(fontWeight = FontWeight.SemiBold, color = c.text)),
                                style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 3, overflow = TextOverflow.Ellipsis,
                            )
                            Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (account != null) Box(Modifier.size(8.dp).clip(CircleShape).background(parseHex(account.color)))
                                Text(
                                    (account?.email ?: "All accounts") + " · " +
                                        (if (f.matchCount > 0) "Matched ${f.matchCount} time${if (f.matchCount == 1) "" else "s"}" else "No matches yet") +
                                        (f.lastMatchedAt?.let { " · last ${timeAgo(it)}" } ?: ""),
                                    Modifier.weight(1f, fill = false), style = MaterialTheme.typography.labelMedium, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                )
                                if (!f.enabled) AuraBadge("Paused", Tone.Warning)
                            }
                        }
                        AuraSwitch(f.enabled, { enabled ->
                            loaded.data = list.map { if (it.id == f.id) it.copy(enabled = enabled) else it }
                            vm.launch("Couldn’t update the filter") {
                                try {
                                    vm.api.patchFilter(f.id, buildJsonObject { put("enabled", enabled) })
                                } catch (e: com.auramail.app.data.ApiException) {
                                    loaded.reload()
                                    // Re-enabling a forwarding filter re-authorises forwarding: the server wants the password.
                                    if (e.passwordRequired) reenable = f else throw e
                                } catch (e: Exception) {
                                    loaded.reload(); throw e
                                }
                            }
                        })
                    }
                    Row(Modifier.fillMaxWidth().padding(start = 46.dp, end = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        PlainIconButton(Icons.Outlined.KeyboardArrowUp, "Move up", { reorder(i, i - 1) }, enabled = i > 0)
                        PlainIconButton(Icons.Outlined.KeyboardArrowDown, "Move down", { reorder(i, i + 1) }, enabled = i < list.lastIndex)
                        Spacer(Modifier.weight(1f))
                        if (f.actions.any { it.type == "forward" }) PlainIconButton(Icons.AutoMirrored.Outlined.ForwardToInbox, "Divert log for ${f.name}", { vm.navigate(Route.DivertLog(f.id, f.name)) })
                        PlainIconButton(Icons.Outlined.PlayArrow, "Run “${f.name}” on existing mail", { confirmRun = f }, tint = c.accentText)
                        PlainIconButton(Icons.Outlined.Edit, "Edit ${f.name}", { vm.navigate(Route.FilterEditor(f)) })
                        PlainIconButton(Icons.Outlined.Delete, "Delete ${f.name}", { confirmDelete = f }, tint = c.danger)
                    }
                }
            }
            AuraButton("New filter", { vm.navigate(Route.FilterEditor(null)) }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Add)
            AuraButton("Divert log", { vm.navigate(Route.DivertLog()) }, Modifier.fillMaxWidth(), kind = com.auramail.app.ui.design.ButtonKind.Secondary, icon = Icons.AutoMirrored.Outlined.ForwardToInbox)
        }
    }

    confirmRun?.let { f ->
        ConfirmDialog(
            title = "Run “${f.name}” on existing mail?",
            message = "Its actions will be applied to every matching message already in ${vm.account(f.accountId)?.email ?: "all your accounts"}.",
            confirmLabel = "Run now", busy = busy,
            onDismiss = { confirmRun = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t run the filter") {
                    try {
                        val r = vm.api.runFilter(f.id)
                        vm.toast(if (r.affected > 0) "Applied to ${r.affected} message${if (r.affected == 1) "" else "s"} (${r.matched} matched)" else "No existing messages matched")
                        loaded.reload()
                        vm.refresh(silent = true)
                        confirmRun = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
    reenable?.let { f ->
        com.auramail.app.ui.design.PasswordPromptDialog(
            title = "Turn forwarding back on?",
            message = "“${f.name}” forwards mail to ${f.actions.filter { it.type == "forward" }.joinToString { it.to.orEmpty() }}. Enter your password to confirm.",
            confirmLabel = "Enable filter", busy = busy, error = pwError,
            onDismiss = { reenable = null; pwError = null },
            onConfirm = { pw ->
                busy = true; pwError = null
                vm.launch {
                    try {
                        vm.api.patchFilter(f.id, buildJsonObject { put("enabled", true); put("currentPassword", pw) })
                        loaded.reload()
                        reenable = null
                    } catch (e: Exception) {
                        pwError = e.message
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
    confirmDelete?.let { f ->
        ConfirmDialog(
            title = "Delete “${f.name}”?", message = "Mail that was already sorted stays where it is.", confirmLabel = "Delete filter", danger = true, busy = busy,
            onDismiss = { confirmDelete = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t delete the filter") {
                    try {
                        vm.api.deleteFilter(f.id)
                        loaded.data = loaded.data?.filterNot { it.id == f.id }
                        vm.toast("Filter deleted")
                        confirmDelete = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
}
