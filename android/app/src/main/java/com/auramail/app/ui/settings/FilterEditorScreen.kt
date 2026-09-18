package com.auramail.app.ui.settings

import androidx.activity.compose.BackHandler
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
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Science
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
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.FilterAction
import com.auramail.app.data.FilterCondition
import com.auramail.app.data.FilterTestResult
import com.auramail.app.data.MailFilter
import com.auramail.app.data.createFilter
import com.auramail.app.data.jsonNullable
import com.auramail.app.data.patchFilter
import com.auramail.app.data.runFilter
import com.auramail.app.data.testFilter
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private data class FilterDraft(
    val name: String,
    val accountId: String?,
    val matchType: String,
    val conditions: List<FilterCondition>,
    val actions: List<FilterAction>,
    val stopProcessing: Boolean,
    val enabled: Boolean,
)

private fun draftOf(f: MailFilter?, accountId: String?) = if (f != null) {
    FilterDraft(f.name, f.accountId, f.matchType, f.conditions, f.actions, f.stopProcessing, f.enabled)
} else {
    FilterDraft("", accountId, "all", listOf(FilterCondition("from", "contains", "")), listOf(FilterAction("move", folderId = "")), false, true)
}

private fun validate(d: FilterDraft): String? {
    if (d.conditions.isEmpty()) return "Add at least one condition"
    for (c in d.conditions) {
        if (isBoolField(c.field)) continue
        if (c.value.isBlank()) return "Fill in every condition value"
        if (c.operator == "matches_regex" && runCatching { Regex(c.value) }.isFailure) return "“${c.value}” isn’t a valid pattern"
    }
    if (d.actions.isEmpty()) return "Add at least one action"
    if (d.actions.any { it.type == "move" && it.folderId.isNullOrBlank() }) return "Choose a folder to move messages to"
    val forwards = d.actions.filter { it.type == "forward" }
    if (forwards.any { !Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(it.to.orEmpty().trim()) }) return "Enter a valid address to forward to"
    if (forwards.size > MAX_FORWARDS) return "Forward to at most $MAX_FORWARDS addresses"
    return null
}

private fun blankAction(type: String) = when (type) {
    "move" -> FilterAction("move", folderId = "")
    "categorize" -> FilterAction("categorize", category = "work")
    "forward" -> FilterAction("forward", to = "")
    else -> FilterAction(type)
}

private fun conditionsJson(list: List<FilterCondition>) = buildJsonArray {
    list.forEach { c ->
        add(buildJsonObject {
            put("field", c.field)
            put("operator", c.operator)
            put("value", if (isBoolField(c.field)) "" else c.value.trim())
        })
    }
}

private fun actionsJson(list: List<FilterAction>) = buildJsonArray {
    list.forEach { a ->
        add(buildJsonObject {
            put("type", a.type)
            if (a.type == "move") put("folderId", a.folderId ?: "")
            if (a.type == "categorize") put("category", a.category ?: "work")
            if (a.type == "forward") put("to", a.to.orEmpty().trim())
        })
    }
}

/** Filter builder (web: FilterBuilder.tsx). */
@Composable
fun FilterEditorScreen(vm: MainViewModel, existing: MailFilter?, seedAccountId: String?) {
    val c = Aura.colors
    val initial = remember { draftOf(existing, seedAccountId) }
    var d by remember { mutableStateOf(initial) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var testing by remember { mutableStateOf(false) }
    var test by remember { mutableStateOf<FilterTestResult?>(null) }
    var testError by remember { mutableStateOf<String?>(null) }
    var confirmDiscard by remember { mutableStateOf(false) }
    var pendingBody by remember { mutableStateOf<JsonObject?>(null) }
    var pwError by remember { mutableStateOf<String?>(null) }
    val dirty = d != initial
    fun set(next: FilterDraft) {
        d = next; error = null
    }
    fun close() = if (dirty && !saving) confirmDiscard = true else { vm.back(); Unit }
    BackHandler { close() }

    val usedTypes = d.actions.map { it.type }.toSet()
    val canAddAction = FILTER_ACTIONS.any { (t, _) -> t !in usedTypes || repeatableAction(t, d.accountId == null) } && d.actions.size < 10
    val scoped = if (d.accountId != null) vm.accounts.filter { it.id == d.accountId } else vm.accounts

    fun submit(body: JsonObject) {
        saving = true
        vm.launch {
            try {
                val saved = if (existing != null) vm.api.patchFilter(existing.id, body) else vm.api.createFilter(body)
                pendingBody = null
                vm.back()
                vm.toastAction(if (existing != null) "Filter saved — it runs on new mail during sync." else "Filter created — it runs on new mail during sync.", "Run on existing mail") {
                    vm.launch("Couldn’t run the filter") {
                        val r = vm.api.runFilter(saved.id)
                        vm.toast("Applied to ${r.affected} message${if (r.affected == 1) "" else "s"} (${r.matched} matched)")
                        vm.refresh(silent = true)
                    }
                }
            } catch (e: com.auramail.app.data.ApiException) {
                // Forwarding to a new address needs the account password (server: details.passwordRequired).
                if (e.passwordRequired) {
                    if (body.containsKey("currentPassword")) pwError = e.message
                    pendingBody = JsonObject(body - "currentPassword")
                } else error = e.message
            } catch (e: Exception) {
                error = e.message ?: "Couldn’t save the filter"
            } finally {
                saving = false
            }
        }
    }

    fun save() {
        validate(d)?.let { error = it; return }
        val body = buildJsonObject {
            put("name", d.name.trim().ifBlank { autoFilterName(d.conditions) })
            put("accountId", jsonNullable(d.accountId))
            put("matchType", d.matchType)
            put("conditions", conditionsJson(d.conditions))
            put("actions", actionsJson(d.actions))
            put("stopProcessing", d.stopProcessing)
            put("enabled", d.enabled)
        }
        submit(body)
    }

    SettingsPage(
        vm, SettingsId.Filters,
        title = if (existing != null) "Edit filter" else "New filter",
        description = "Filters run on new mail as it syncs, in priority order.",
    ) {
        GlassCard {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                AuraTextField(d.name, { set(d.copy(name = it)) }, label = "Name", placeholder = "e.g. Acme invoices",
                    hint = if (d.name.isBlank()) "Leave blank to use “${autoFilterName(d.conditions)}”" else null)
                SelectField(
                    listOf<Pair<String?, String>>(null to "All accounts") + vm.accounts.map { it.id to if (it.displayName.isNotBlank()) "${it.displayName} — ${it.email}" else it.email },
                    d.accountId,
                    { acct ->
                        // A folder from another account can't be a target any more.
                        set(d.copy(accountId = acct, actions = d.actions.map { a ->
                            if (a.type == "move" && acct != null && vm.folder(a.folderId)?.accountId != acct) a.copy(folderId = "") else a
                        }))
                        test = null
                    },
                    label = "Applies to",
                )
            }
        }

        SectionHeader("If a message matches")
        SegmentedControl(listOf("all" to "All of these", "any" to "Any of these"), d.matchType, { set(d.copy(matchType = it)); test = null })
        d.conditions.forEachIndexed { i, cond ->
            val bool = isBoolField(cond.field)
            val meta = FILTER_FIELDS.firstOrNull { it.value == cond.field }
            val regexError = if (cond.operator == "matches_regex" && cond.value.isNotEmpty() && runCatching { Regex(cond.value) }.isFailure) "Invalid pattern" else null
            GlassCard {
                Column(Modifier.padding(start = 14.dp, end = 6.dp, top = 8.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(if (i == 0) "IF" else if (d.matchType == "all") "AND" else "OR", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = c.accentText)
                        Spacer(Modifier.weight(1f))
                        if (d.conditions.size > 1) PlainIconButton(Icons.Outlined.Close, "Remove condition", { set(d.copy(conditions = d.conditions.filterIndexed { j, _ -> j != i })); test = null })
                        else Spacer(Modifier.size(40.dp))
                    }
                    Column(Modifier.padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            SelectField(FILTER_FIELDS.map { it.value to it.label }, cond.field, { field ->
                                val nextBool = isBoolField(field)
                                val op = if (nextBool) "is_true" else if (bool) "contains" else cond.operator
                                set(d.copy(conditions = d.conditions.mapIndexed { j, x -> if (j == i) FilterCondition(field, op, if (nextBool) "" else cond.value) else x }))
                                test = null
                            }, Modifier.weight(1f))
                            SelectField(if (bool) BOOL_OPERATORS else TEXT_OPERATORS, cond.operator, { op ->
                                set(d.copy(conditions = d.conditions.mapIndexed { j, x -> if (j == i) x.copy(operator = op) else x })); test = null
                            }, Modifier.weight(1f))
                        }
                        if (!bool) {
                            AuraTextField(cond.value, { v -> set(d.copy(conditions = d.conditions.mapIndexed { j, x -> if (j == i) x.copy(value = v) else x })); test = null },
                                placeholder = if (cond.operator == "matches_regex") "^invoice-\\d+" else meta?.placeholder, error = regexError, mono = cond.operator == "matches_regex")
                        } else {
                            Text(if (cond.operator == "is_false") "Messages without attachments" else "Messages with at least one attachment", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                        }
                    }
                }
            }
        }
        AuraButton("Add condition", { set(d.copy(conditions = d.conditions + FilterCondition("subject", "contains", ""))); test = null }, kind = ButtonKind.Ghost, icon = Icons.Outlined.Add, small = true)

        SectionHeader("Then")
        d.actions.forEachIndexed { i, a ->
            GlassCard {
                Column(Modifier.padding(start = 14.dp, end = 6.dp, top = 8.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        SelectField(
                            FILTER_ACTIONS, a.type, { t -> set(d.copy(actions = d.actions.mapIndexed { j, x -> if (j == i) blankAction(t) else x })) },
                            Modifier.weight(1f),
                            disabledOptions = FILTER_ACTIONS.map { it.first }.filter { t -> t != a.type && t in usedTypes && !repeatableAction(t, d.accountId == null) }.toSet(),
                        )
                        if (d.actions.size > 1) PlainIconButton(Icons.Outlined.Close, "Remove action", { set(d.copy(actions = d.actions.filterIndexed { j, _ -> j != i })) })
                        else Spacer(Modifier.size(40.dp))
                    }
                    Box(Modifier.padding(end = 8.dp)) {
                        when (a.type) {
                            "move" -> {
                                val options = scoped.flatMap { acct ->
                                    vm.folders.filter { it.accountId == acct.id && it.selectable }.map { f ->
                                        f.id to ("  ".repeat(f.depth) + f.name + if (d.accountId == null) " · ${acct.email}" else "")
                                    }
                                }
                                SelectField(options, a.folderId ?: "", { fid -> set(d.copy(actions = d.actions.mapIndexed { j, x -> if (j == i) x.copy(folderId = fid) else x })) },
                                    placeholder = if (options.isEmpty()) "No folders synced yet" else "Choose a folder…", label = "Destination folder")
                            }
                            "forward" -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                AuraTextField(a.to.orEmpty(), { v -> set(d.copy(actions = d.actions.mapIndexed { j, x -> if (j == i) x.copy(to = v) else x })) },
                                    label = "Forward to", placeholder = "someone@example.com", keyboardType = androidx.compose.ui.text.input.KeyboardType.Email)
                                Text("Every matching new inbox arrival is forwarded immediately from the account it arrived in — there’s no undo. Run on existing mail never forwards.", style = MaterialTheme.typography.bodySmall, color = c.text2)
                                if (existing != null) AuraButton("View divert log", { vm.navigate(com.auramail.app.ui.Route.DivertLog(existing.id, existing.name)) }, kind = ButtonKind.Ghost, small = true)
                            }
                            "categorize" -> SelectField(MAIL_CATEGORIES, a.category ?: "work", { cat -> set(d.copy(actions = d.actions.mapIndexed { j, x -> if (j == i) x.copy(category = cat) else x })) }, label = "Category")
                            "mark_spam" -> Text("Moves to Junk and trains the spam classifier", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                            "no_notify" -> Text("Deliver silently — no push or in-app alert", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                            else -> Unit
                        }
                    }
                }
            }
        }
        if (d.accountId == null && d.actions.any { it.type == "move" } && vm.accounts.size > 1) {
            Row(Modifier.padding(horizontal = 6.dp)) {
                androidx.compose.material3.Icon(Icons.Outlined.Info, null, Modifier.size(16.dp).padding(top = 2.dp), tint = c.text2)
                Spacer(Modifier.width(6.dp))
                Text("Folders belong to one account, so a move only applies to matching messages from that folder’s account. Add another “Move to folder” action to cover other accounts.", style = MaterialTheme.typography.bodySmall, color = c.text2)
            }
        }
        AuraButton("Add action", {
            val next = FILTER_ACTIONS.firstOrNull { it.first !in usedTypes }?.first ?: "move"
            set(d.copy(actions = d.actions + blankAction(next)))
        }, kind = ButtonKind.Ghost, icon = Icons.Outlined.Add, small = true, enabled = canAddAction)

        GlassGroup {
            ToggleRow("Stop processing more rules after this one", d.stopProcessing, { set(d.copy(stopProcessing = it)) })
            Hairline()
            ToggleRow("Enabled", d.enabled, { set(d.copy(enabled = it)) }, subtitle = if (d.enabled) "Runs on new mail during sync." else "Paused — kept for later.")
        }

        GlassCard {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Summary · " + (vm.account(d.accountId)?.email ?: "all accounts"), style = MaterialTheme.typography.labelLarge, color = c.text2)
                val preview = MailFilter("draft", d.name, d.accountId, d.enabled, 0, d.matchType, d.conditions, d.actions, d.stopProcessing)
                Text(filterSentence(preview, vm.folders, vm.accounts, SpanStyle(fontWeight = FontWeight.SemiBold, color = c.text)), style = MaterialTheme.typography.bodyMedium, color = c.text2)
                AuraButton("Test on recent mail", {
                    if (d.conditions.any { !isBoolField(it.field) && it.value.isBlank() }) {
                        testError = "Fill in every condition value first"; return@AuraButton
                    }
                    testing = true; testError = null
                    vm.launch {
                        try {
                            test = vm.api.testFilter(buildJsonObject {
                                if (d.accountId != null) put("accountId", d.accountId)
                                put("matchType", d.matchType)
                                put("conditions", conditionsJson(d.conditions))
                            })
                        } catch (e: Exception) {
                            testError = e.message
                        } finally {
                            testing = false
                        }
                    }
                }, kind = ButtonKind.Secondary, icon = Icons.Outlined.Science, loading = testing, small = true)
                InlineError(testError)
                test?.let { t ->
                    Text("Would match ${t.matched} of the last 500 messages.", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.text)
                    t.sample.take(8).forEach { m ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(8.dp).clip(CircleShape).background(vm.account(m.accountId)?.let { parseHex(it.color) } ?: c.fillActive))
                            Spacer(Modifier.width(8.dp))
                            Text(m.from.display, Modifier.width(96.dp), style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(m.subject.ifBlank { "(no subject)" }, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (m.hasAttachments) androidx.compose.material3.Icon(Icons.Outlined.Attachment, null, Modifier.size(14.dp), tint = c.text2)
                            Text(shortDate(m.date), Modifier.padding(start = 6.dp), style = MaterialTheme.typography.labelSmall, color = c.text2)
                        }
                    }
                }
            }
        }
        InlineError(error)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraButton("Cancel", ::close, Modifier.weight(1f), kind = ButtonKind.Secondary)
            AuraButton(if (existing != null) "Save filter" else "Create filter", ::save, Modifier.weight(1f), loading = saving)
        }
    }

    pendingBody?.let { body ->
        com.auramail.app.ui.design.PasswordPromptDialog(
            title = "Confirm forwarding",
            message = "Forwarding mail to a new address needs your AuraMail password.",
            confirmLabel = if (existing != null) "Save filter" else "Create filter",
            busy = saving, error = pwError,
            onDismiss = { pendingBody = null; pwError = null },
            onConfirm = { pw -> submit(JsonObject(body + ("currentPassword" to JsonPrimitive(pw)))) },
        )
    }
    if (confirmDiscard) {
        ConfirmDialog("Discard this filter?", "Your changes haven’t been saved.", "Discard", onConfirm = { confirmDiscard = false; vm.back() }, onDismiss = { confirmDiscard = false }, danger = true)
    }
}
