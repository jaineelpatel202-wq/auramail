package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Groups
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.str
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Contacts
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AppJson
import com.auramail.app.data.MailTemplate
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.escapeHtml
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.mail.htmlSnippet
import com.auramail.app.ui.organize.formatWhen
import com.auramail.app.ui.organize.pickDateTime
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/** Plain text typed on the phone → simple paragraphs of HTML (the web editor stores HTML). */
fun textToHtml(text: String): String =
    text.trim().split(Regex("\\n{2,}")).filter { it.isNotBlank() }
        .joinToString("") { "<p>${escapeHtml(it).replace("\n", "<br>")}</p>" }

/** HTML stored by the web app → editable plain text, keeping paragraph breaks. */
fun htmlToPlain(html: String): String =
    htmlSnippet(html.replace(Regex("(?i)<br\\s*/?>"), "\u0001").replace(Regex("(?i)</p>"), "\u0001\u0001"))
        .replace(Regex(" ?\u0001 ?"), "\n").trim()

private fun newId() = "m" + java.util.UUID.randomUUID().toString().replace("-", "").take(16)

/* ───────────── Automatic replies (out of office) ───────────── */

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AutoRepliesSection(vm: MainViewModel) {
    val c = Aura.colors
    val ctx = LocalContext.current
    val saved = vm.settings.autoReply
    var enabled by remember { mutableStateOf(saved.enabled) }
    var scheduled by remember { mutableStateOf(saved.scheduled) }
    var startAt by remember { mutableStateOf(saved.startAt) }
    var endAt by remember { mutableStateOf(saved.endAt) }
    var subject by remember { mutableStateOf(saved.subject) }
    var body by remember { mutableStateOf(htmlToPlain(saved.html)) }
    var contactsOnly by remember { mutableStateOf(saved.contactsOnly) }
    var accountIds by remember { mutableStateOf(saved.accountIds.toSet()) }
    var error by remember { mutableStateOf<String?>(null) }
    val dirty = enabled != saved.enabled || scheduled != saved.scheduled || startAt != saved.startAt || endAt != saved.endAt ||
        subject != saved.subject || body != htmlToPlain(saved.html) || contactsOnly != saved.contactsOnly || accountIds != saved.accountIds.toSet()

    fun save() {
        if (scheduled && (startAt == null || endAt == null || endAt!! <= startAt!!)) { error = "Choose a start and an end after it"; return }
        error = null
        vm.updateSetting(buildJsonObject {
            putJsonObject("autoReply") {
                put("enabled", enabled)
                put("scheduled", scheduled)
                val start = startAt
                val end = endAt
                if (start != null) put("startAt", start) else put("startAt", JsonNull)
                if (end != null) put("endAt", end) else put("endAt", JsonNull)
                put("subject", subject.trim().ifBlank { "Out of office" })
                // Keep the web's formatting when the text wasn't touched here.
                put("html", if (body == htmlToPlain(saved.html)) saved.html else textToHtml(body))
                putJsonArray("accountIds") { accountIds.forEach { add(it) } }
                put("contactsOnly", contactsOnly)
            }
        })
        vm.toast(if (enabled) "Automatic replies are on" else "Automatic replies saved")
    }

    SettingsPage(vm, SettingsId.AutoReplies) {
        GlassGroup {
            ToggleRow("Send automatic replies", enabled, { enabled = it }, subtitle = if (enabled) "People who email you get the reply below, once each." else "Off.", icon = Icons.Outlined.EventBusy)
            Hairline()
            ToggleRow("Only during a set time", scheduled, { scheduled = it }, icon = Icons.Outlined.Schedule)
            if (scheduled) {
                Hairline()
                SettingRow("Start", subtitle = startAt?.let { formatWhen(it) } ?: "Choose", onClick = { pickDateTime(ctx) { startAt = it } })
                Hairline()
                SettingRow("End", subtitle = endAt?.let { formatWhen(it) } ?: "Choose", onClick = { pickDateTime(ctx) { endAt = it } })
            }
            Hairline()
            ToggleRow("Only reply to my contacts", contactsOnly, { contactsOnly = it }, icon = Icons.Outlined.Contacts)
        }
        if (vm.accounts.size > 1) {
            GlassGroup("Accounts that reply", description = "None chosen means every linked account replies.") {
                FlowRow(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    vm.accounts.forEach { a ->
                        AuraChip(a.email, a.id in accountIds, { accountIds = if (a.id in accountIds) accountIds - a.id else accountIds + a.id })
                    }
                }
            }
        }
        AuraTextField(subject, { subject = it }, label = "Subject")
        AuraTextField(body, { body = it }, label = "Message", singleLine = false, minLines = 5, maxLines = 14)
        InlineError(error)
        AuraButton("Save", ::save, Modifier.fillMaxWidth(), enabled = dirty)
        Text("Replies are sent by your AuraMail server, so they work even when this phone is off.", style = MaterialTheme.typography.bodySmall, color = c.text2)
    }
}

/* ───────────── Templates ───────────── */

@Composable
fun TemplatesSection(vm: MainViewModel) {
    val c = Aura.colors
    val list = vm.settings.templates
    var editing by remember { mutableStateOf<MailTemplate?>(null) }
    var deleting by remember { mutableStateOf<MailTemplate?>(null) }

    fun saveAll(next: List<MailTemplate>) = vm.updateSetting(buildJsonObject {
        put("templates", AppJson.encodeToJsonElement(ListSerializer(MailTemplate.serializer()), next))
    })

    SettingsPage(vm, SettingsId.Templates, actions = {
        com.auramail.app.ui.design.GlassIconButton(Icons.Outlined.Add, "New template", { editing = MailTemplate(id = "") })
    }) {
        if (list.isEmpty()) {
            EmptyState(Icons.Outlined.Description, "No templates yet", message = "Save text you send often, then insert it from the composer’s ⋯ menu.", actionLabel = "New template", onAction = { editing = MailTemplate(id = "") })
        } else GlassGroup {
            list.forEachIndexed { i, t ->
                if (i > 0) Hairline()
                SettingRow(t.name, subtitle = listOf(t.subject, htmlSnippet(t.html)).filter { it.isNotBlank() }.joinToString(" · ").take(120), onClick = { editing = t }) {
                    PlainIconButton(Icons.Outlined.Close, "Delete ${t.name}", { deleting = t }, tint = c.text2)
                }
            }
        }
    }

    editing?.let { t ->
        var name by remember(t) { mutableStateOf(t.name) }
        var subject by remember(t) { mutableStateOf(t.subject) }
        var body by remember(t) { mutableStateOf(htmlToPlain(t.html)) }
        GlassSheet({ editing = null }, if (t.id.isEmpty()) "New template" else "Edit template") {
            AuraTextField(name, { name = it }, label = "Name")
            AuraTextField(subject, { subject = it }, label = "Subject (optional)")
            AuraTextField(body, { body = it }, label = "Text", singleLine = false, minLines = 5, maxLines = 14)
            AuraButton("Save", {
                val html = if (t.id.isNotEmpty() && body == htmlToPlain(t.html)) t.html else textToHtml(body)
                val next = MailTemplate(id = t.id.ifEmpty { newId() }, name = name.trim(), subject = subject.trim(), html = html)
                saveAll(if (t.id.isEmpty()) list + next else list.map { if (it.id == t.id) next else it })
                editing = null
            }, Modifier.fillMaxWidth(), enabled = name.isNotBlank() && body.isNotBlank())
        }
    }
    deleting?.let { t ->
        ConfirmDialog("Delete “${t.name}”?", null, "Delete", danger = true, onDismiss = { deleting = null }, onConfirm = {
            saveAll(list.filterNot { it.id == t.id }); deleting = null
        })
    }
}

/* ───────────── Blocked senders & phishing reports ───────────── */

@Composable
fun BlockedSendersSection(vm: MainViewModel) {
    val c = Aura.colors
    val list = vm.settings.blockedSenders
    var entry by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var reportTo by remember { mutableStateOf(vm.settings.phishingReportAddress) }

    fun saveList(next: List<String>) = vm.updateSetting(buildJsonObject {
        put("blockedSenders", AppJson.encodeToJsonElement(ListSerializer(String.serializer()), next))
    })

    SettingsPage(vm, SettingsId.Blocked) {
        GlassGroup("Blocked", description = "Mail from these addresses, or anyone at these domains, goes straight to Junk.") {
            if (list.isEmpty()) Text("Nobody is blocked.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2)
            list.forEachIndexed { i, b ->
                if (i > 0) Hairline()
                SettingRow(b, icon = Icons.Outlined.Block) {
                    PlainIconButton(Icons.Outlined.Close, "Unblock $b", { saveList(list - b) }, tint = c.text2)
                }
            }
        }
        AuraTextField(entry, { entry = it; error = null }, label = "Block an address or domain", placeholder = "name@example.com or @example.com", keyboardType = KeyboardType.Email, error = error)
        AuraButton("Block", {
            val e = entry.trim().lowercase().removePrefix("*")
            val ok = Regex("^@[a-z0-9.-]+\\.[a-z0-9-]+$").matches(e) || Regex("^[^\\s@<>()\",;:]+@[^\\s@<>()\",;:]+\\.[^\\s@<>()\",;:]+$").matches(e)
            if (!ok) { error = "Enter an email address or @domain"; return@AuraButton }
            if (e !in list) saveList(list + e)
            entry = ""
        }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.Outlined.Block)

        GlassGroup("Report phishing", description = "“Report phishing” moves the email to Junk, blocks the sender and forwards it here. Leave empty to only block.") {
            Column12 {
                AuraTextField(reportTo, { reportTo = it }, placeholder = "report@phishing.gov.uk", keyboardType = KeyboardType.Email)
                if (reportTo.trim() != vm.settings.phishingReportAddress) {
                    AuraButton("Save", { vm.patchRoot("phishingReportAddress", reportTo.trim()) }, Modifier.fillMaxWidth(), small = true)
                }
            }
        }
    }
}

@Composable
private fun Column12(content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) =
    androidx.compose.foundation.layout.Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)

/** Sets one top-level settings key. */
private fun MainViewModel.patchRoot(key: String, value: String) = updateSetting(buildJsonObject { put(key, value) })

/* ───────────── Quick steps ───────────── */

val QUICK_ACTION_LABEL = linkedMapOf(
    "read" to "Mark as read", "unread" to "Mark as unread", "flag" to "Flag", "unflag" to "Remove flag",
    "archive" to "Archive", "trash" to "Delete", "pin" to "Pin to top", "spam" to "Move to Junk",
    "move" to "Move to folder", "categorize" to "Categorise", "label" to "Add label", "snooze" to "Snooze",
    "reply" to "Reply", "replyAll" to "Reply all", "forward" to "Forward to",
)

private val SNOOZE_HOURS = listOf(1 to "1 hour", 3 to "3 hours", 24 to "1 day", 72 to "3 days", 168 to "1 week")

/** "Move to folder: Clients", "Snooze: 1 day"… */
fun quickActionText(vm: MainViewModel, a: kotlinx.serialization.json.JsonObject): String {
    val type = a.str("type") ?: return "?"
    val base = QUICK_ACTION_LABEL[type] ?: type
    val detail = when (type) {
        "move" -> vm.folder(a.str("folderId"))?.name ?: "(missing folder)"
        "label" -> vm.label(a.str("labelId"))?.name ?: "(missing label)"
        "categorize" -> a.str("category")?.let { com.auramail.app.ui.dashboard.CATEGORY_LABELS[it]?.first } ?: a.str("category")
        "snooze" -> a.str("hours")?.toDoubleOrNull()?.toInt()?.let { h -> SNOOZE_HOURS.firstOrNull { it.first == h }?.second ?: "$h hours" }
        "forward" -> a.str("to")
        else -> null
    }
    return if (detail != null) "$base: $detail" else base
}

private fun com.auramail.app.data.QuickStep.toJson() = buildJsonObject {
    put("id", id); put("name", name)
    putJsonArray("actions") { actions.forEach { add(it) } }
}

@Composable
fun QuickStepsSection(vm: MainViewModel) {
    val c = Aura.colors
    val list = vm.settings.quickSteps
    var editing by remember { mutableStateOf<com.auramail.app.data.QuickStep?>(null) }
    var deleting by remember { mutableStateOf<com.auramail.app.data.QuickStep?>(null) }

    fun saveAll(next: List<com.auramail.app.data.QuickStep>) = vm.updateSetting(buildJsonObject {
        putJsonArray("quickSteps") { next.forEach { add(it.toJson()) } }
    })

    SettingsPage(vm, SettingsId.QuickSteps, actions = {
        com.auramail.app.ui.design.GlassIconButton(Icons.Outlined.Add, "New quick step", { editing = com.auramail.app.data.QuickStep(id = "") })
    }) {
        if (list.isEmpty()) {
            EmptyState(Icons.Outlined.Bolt, "No quick steps yet", message = "Bundle actions you repeat, like “Mark as read and move to Done”, then run them from an email’s ⋯ menu.", actionLabel = "New quick step", onAction = { editing = com.auramail.app.data.QuickStep(id = "") })
        } else GlassGroup {
            list.forEachIndexed { i, q ->
                if (i > 0) Hairline()
                SettingRow(q.name, subtitle = q.actions.joinToString(" → ") { quickActionText(vm, it) }, onClick = { editing = q }) {
                    PlainIconButton(Icons.Outlined.Close, "Delete ${q.name}", { deleting = q }, tint = c.text2)
                }
            }
        }
    }

    editing?.let { q ->
        var name by remember(q) { mutableStateOf(q.name) }
        var actions by remember(q) { mutableStateOf(q.actions) }
        var adding by remember(q) { mutableStateOf<String?>(null) } // null | "type" | "move" | "label" | "categorize" | "snooze" | "forward"
        fun addAction(type: String, key: String? = null, value: Any? = null) {
            actions = actions + buildJsonObject {
                put("type", type)
                when (value) {
                    is String -> put(key!!, value)
                    is Int -> put(key!!, value)
                }
            }
            adding = null
        }
        if (adding == null) GlassSheet({ editing = null }, if (q.id.isEmpty()) "New quick step" else "Edit quick step") {
            AuraTextField(name, { name = it }, label = "Name", placeholder = "e.g. Done for today")
            GlassGroup("Actions, in order") {
                if (actions.isEmpty()) Text("Add at least one action.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2)
                actions.forEachIndexed { i, a ->
                    if (i > 0) Hairline()
                    SettingRow("${i + 1}. ${quickActionText(vm, a)}") {
                        PlainIconButton(Icons.Outlined.Close, "Remove", { actions = actions.filterIndexed { j, _ -> j != i } }, tint = c.text2)
                    }
                }
            }
            AuraButton("Add action", { adding = "type" }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.Outlined.Add, small = true)
            AuraButton("Save", {
                val next = com.auramail.app.data.QuickStep(id = q.id.ifEmpty { newId() }, name = name.trim(), actions = actions)
                saveAll(if (q.id.isEmpty()) list + next else list.map { if (it.id == q.id) next else it })
                editing = null
            }, Modifier.fillMaxWidth(), enabled = name.isNotBlank() && actions.isNotEmpty())
        }
        when (adding) {
            "type" -> com.auramail.app.ui.mail.PickerSheet("Add action", QUICK_ACTION_LABEL.map { (k, v) -> Triple(k, v, false) }, onDismiss = { adding = null }) { t ->
                if (t in setOf("move", "label", "categorize", "snooze", "forward")) adding = t else addAction(t)
            }
            "move" -> com.auramail.app.ui.mail.PickerSheet("Move to folder", com.auramail.app.ui.mail.folderOptions(vm, emptySet()), onDismiss = { adding = null }) { addAction("move", "folderId", it) }
            "label" -> com.auramail.app.ui.mail.PickerSheet("Add label", vm.labels.map { Triple(it.id, it.name, false) }, empty = "No labels yet.", onDismiss = { adding = null }) { addAction("label", "labelId", it) }
            "categorize" -> com.auramail.app.ui.mail.PickerSheet("Categorise as", com.auramail.app.ui.dashboard.CATEGORY_LABELS.map { (k, v) -> Triple(k, v.first, false) }, onDismiss = { adding = null }) { addAction("categorize", "category", it) }
            "snooze" -> com.auramail.app.ui.mail.PickerSheet("Snooze for", SNOOZE_HOURS.map { Triple(it.first.toString(), it.second, false) }, onDismiss = { adding = null }) { addAction("snooze", "hours", it.toInt()) }
            "forward" -> com.auramail.app.ui.design.TextPromptDialog(
                "Forward to", "Email address", "", "Add", placeholder = "name@example.com",
                validate = { if (Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(it.trim())) null else "Enter an email address" },
                onDismiss = { adding = null }, onConfirm = { addAction("forward", "to", it.trim()) },
            )
        }
    }
    deleting?.let { q ->
        ConfirmDialog("Delete “${q.name}”?", null, "Delete", danger = true, onDismiss = { deleting = null }, onConfirm = {
            saveAll(list.filterNot { it.id == q.id }); deleting = null
        })
    }
}

/* ───────────── Contact groups ───────────── */

@Composable
fun ContactGroupsSection(vm: MainViewModel) {
    val c = Aura.colors
    val list = vm.settings.contactGroups
    var editing by remember { mutableStateOf<com.auramail.app.data.ContactGroup?>(null) }
    var deleting by remember { mutableStateOf<com.auramail.app.data.ContactGroup?>(null) }

    fun saveAll(next: List<com.auramail.app.data.ContactGroup>) = vm.updateSetting(buildJsonObject {
        put("contactGroups", AppJson.encodeToJsonElement(ListSerializer(com.auramail.app.data.ContactGroup.serializer()), next))
    })

    SettingsPage(vm, SettingsId.ContactGroups, actions = {
        com.auramail.app.ui.design.GlassIconButton(Icons.Outlined.Add, "New group", { editing = com.auramail.app.data.ContactGroup(id = "") })
    }) {
        if (list.isEmpty()) {
            EmptyState(Icons.Outlined.Groups, "No contact groups yet", message = "Name a list of people, then type the name in To, Cc or Bcc to add them all.", actionLabel = "New group", onAction = { editing = com.auramail.app.data.ContactGroup(id = "") })
        } else GlassGroup {
            list.forEachIndexed { i, g ->
                if (i > 0) Hairline()
                SettingRow(g.name, subtitle = "${g.members.size} · " + g.members.joinToString(", ") { it.name.ifBlank { it.address } }.take(100), onClick = { editing = g }) {
                    PlainIconButton(Icons.Outlined.Close, "Delete ${g.name}", { deleting = g }, tint = c.text2)
                }
            }
        }
    }

    editing?.let { g ->
        var name by remember(g) { mutableStateOf(g.name) }
        val members = remember(g) { com.auramail.app.ui.compose.RecipientState(g.members) }
        GlassSheet({ editing = null }, if (g.id.isEmpty()) "New group" else "Edit group") {
            AuraTextField(name, { name = it }, label = "Name", placeholder = "e.g. Care team")
            androidx.compose.foundation.layout.Column(Modifier.fillMaxWidth().glassCard()) {
                com.auramail.app.ui.compose.RecipientField(vm, "People", members)
            }
            AuraButton("Save", {
                if (!members.commit()) return@AuraButton
                val next = com.auramail.app.data.ContactGroup(id = g.id.ifEmpty { newId() }, name = name.trim(), members = members.list.toList())
                saveAll(if (g.id.isEmpty()) list + next else list.map { if (it.id == g.id) next else it })
                editing = null
            }, Modifier.fillMaxWidth(), enabled = name.isNotBlank())
        }
    }
    deleting?.let { g ->
        ConfirmDialog("Delete “${g.name}”?", "The people stay in your contacts.", "Delete", danger = true, onDismiss = { deleting = null }, onConfirm = {
            saveAll(list.filterNot { it.id == g.id }); deleting = null
        })
    }
}

@Composable
private fun Modifier.glassCard(): Modifier = glass(corner = 16.dp, shadow = false)
