package com.auramail.app.ui.mail

import android.net.Uri
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.automirrored.outlined.Forward
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.automirrored.outlined.ReplyAll
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Category
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DeleteForever
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.ImageNotSupported
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Report
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.PriorityHigh
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Address
import com.auramail.app.data.MessageDetail
import com.auramail.app.data.ThreadDetail
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.LabelChip
import com.auramail.app.ui.common.escapeHtml
import com.auramail.app.ui.common.fileSize
import com.auramail.app.ui.common.longDate
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.CenteredLoading
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.accent
import kotlinx.coroutines.delay

@Composable
fun ThreadScreen(vm: MainViewModel, route: Route.Thread) {
    val c = Aura.colors
    var detail by remember { mutableStateOf<ThreadDetail?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var menu by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf<String?>(null) } // "move" | "label"
    var organize by remember { mutableStateOf<String?>(null) } // null = closed, "" = menu, "snooze" | "due" = straight to that
    val state = vm.threads.firstOrNull { it.threadId == route.threadId }?.state

    LaunchedEffect(route.threadId, reload) {
        error = null
        try {
            detail = vm.api.thread(route.threadId)
        } catch (e: Exception) {
            error = e.message ?: "Couldn't open this conversation"
        }
    }
    // Opening never marks read unless the user asked for it (Settings → Reading), matching the web app.
    LaunchedEffect(detail?.threadId) {
        val d = detail ?: return@LaunchedEffect
        if (vm.settings.reading.markAsReadOnOpen && d.messages.any { !it.seen }) {
            delay(vm.settings.reading.markAsReadDelaySeconds * 1000L)
            vm.threadAction(listOf(d.threadId), "read")
        }
    }

    val latest = detail?.messages?.lastOrNull()
    val flagged = detail?.messages?.any { it.flagged } == true

    fun act(action: String, folderId: String? = null, labelId: String? = null, category: String? = null) {
        vm.threadAction(listOf(route.threadId), action, folderId, labelId, category = category)
        if (action in setOf("archive", "trash", "delete", "spam", "not_spam", "move", "unread")) vm.back()
        else reload++
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            GlassTopBar("", onNav = { vm.back() }) {
                GlassIconButton(Icons.Outlined.Archive, "Archive", { act("archive") })
                GlassIconButton(Icons.Outlined.Delete, "Move to Trash", { act("trash") })
                GlassIconButton(
                    if (flagged) Icons.Filled.Star else Icons.Outlined.StarOutline, if (flagged) "Unflag" else "Flag",
                    { act(if (flagged) "unflag" else "flag") }, tint = if (flagged) c.star else c.text,
                )
                Box {
                    GlassIconButton(Icons.Outlined.MoreVert, "More", { menu = true })
                    DropdownMenu(
                        expanded = menu, onDismissRequest = { menu = false }, shape = RoundedCornerShape(16.dp),
                        containerColor = if (c.dark) Color(0xFF22252E) else Color.White,
                    ) {
                        DropdownMenuItem(text = { Text("Mark as unread") }, leadingIcon = { Icon(Icons.Outlined.MarkEmailUnread, null) }, onClick = { menu = false; act("unread") })
                        val pinned = state?.pinned == true
                        DropdownMenuItem(text = { Text(if (pinned) "Unpin" else "Pin to top") }, leadingIcon = { Icon(Icons.Outlined.PushPin, null) }, onClick = {
                            menu = false
                            vm.setThreadState(listOf(route.threadId), pinned = !pinned, message = if (pinned) "Unpinned" else "Pinned to the top")
                        })
                        DropdownMenuItem(text = { Text("Snooze…") }, leadingIcon = { Icon(Icons.Outlined.Schedule, null) }, onClick = { menu = false; organize = "snooze" })
                        if (vm.settings.quickSteps.isNotEmpty()) DropdownMenuItem(text = { Text("Quick steps…") }, leadingIcon = { Icon(Icons.Outlined.Bolt, null) }, onClick = { menu = false; picker = "quick" })
                        DropdownMenuItem(text = { Text("Organize…") }, leadingIcon = { Icon(Icons.Outlined.Tune, null) }, onClick = { menu = false; organize = "" })
                        DropdownMenuItem(text = { Text("Move to…") }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.DriveFileMove, null) }, onClick = { menu = false; picker = "move" })
                        DropdownMenuItem(text = { Text("Labels…") }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Label, null) }, onClick = { menu = false; picker = "label" })
                        DropdownMenuItem(text = { Text("Set category…") }, leadingIcon = { Icon(Icons.Outlined.Category, null) }, onClick = { menu = false; picker = "category" })
                        val isJunk = vm.folder(latest?.folderId)?.specialUse == "junk"
                        val inBin = vm.folder(latest?.folderId)?.specialUse in setOf("trash", "junk")
                        if (inBin) DropdownMenuItem(
                            text = { Text("Delete forever", color = c.danger) },
                            leadingIcon = { Icon(Icons.Outlined.DeleteForever, null, tint = c.danger) },
                            onClick = { menu = false; picker = "delete" },
                        )
                        DropdownMenuItem(
                            text = { Text(if (isJunk) "Not junk" else "Report junk") },
                            leadingIcon = { Icon(Icons.Outlined.Report, null) },
                            onClick = { menu = false; act(if (isJunk) "not_spam" else "spam") },
                        )
                    }
                }
            }
            val d = detail
            Box(Modifier.weight(1f)) {
                when {
                    d == null && error != null -> ErrorState(error!!) { reload++ }
                    d == null -> CenteredLoading()
                    else -> ThreadBody(vm, d)
                }
            }
            if (latest != null) ReplyBar(vm, latest)
        }
    }

    val d = detail
    if (organize != null && d != null) {
        com.auramail.app.ui.organize.OrganizeSheet(
            vm, d, state,
            onDismiss = { organize = null },
            onLeave = { vm.back() },
            onChanged = { reload++ },
            start = organize?.ifBlank { null },
        )
    }
    if (picker == "move" && d != null) {
        val accountId = d.messages.lastOrNull()?.accountId
        val options = vm.folders.filter { it.accountId == accountId && it.selectable }
        PickerSheet("Move to", options.map { Triple(it.id, "  ".repeat(it.depth) + it.name, false) }, onDismiss = { picker = null }) { id ->
            picker = null
            act("move", folderId = id)
        }
    }
    if (picker == "quick") {
        PickerSheet("Quick steps", vm.settings.quickSteps.map { Triple(it.id, it.name, false) }, onDismiss = { picker = null }) { id ->
            picker = null
            vm.settings.quickSteps.firstOrNull { it.id == id }?.let { step ->
                vm.runQuickStep(step, listOf(route.threadId), onLeave = { if (vm.current == route) vm.back() })
            }
        }
    }
    if (picker == "category" && d != null) {
        val current = d.messages.lastOrNull()?.category
        PickerSheet("Set category", com.auramail.app.ui.dashboard.CATEGORY_LABELS.map { (k, v) -> Triple(k, v.first, k == current) }, onDismiss = { picker = null }) { k ->
            picker = null
            act("categorize", category = k)
        }
    }
    if (picker == "delete" && d != null) {
        com.auramail.app.ui.design.ConfirmDialog(
            "Delete this conversation forever?", "It’s removed from the mail server too. This can’t be undone.", "Delete forever", danger = true,
            onDismiss = { picker = null }, onConfirm = { picker = null; act("delete") },
        )
    }
    if (picker == "label" && d != null) {
        val applied = d.messages.flatMap { it.labelIds }.toSet()
        PickerSheet(
            "Labels",
            vm.labels.map { Triple(it.id, it.name, it.id in applied) },
            empty = "No labels yet — create them in Settings → Labels.",
            onDismiss = { picker = null },
        ) { id ->
            picker = null
            act(if (id in applied) "unlabel" else "label", labelId = id)
        }
    }
}

@Composable
private fun ReplyBar(vm: MainViewModel, latest: MessageDetail) {
    val primaryAll = vm.settings.sending.defaultReply == "replyAll"
    Row(
        Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 10.dp).glass(corner = 22.dp, strong = true).padding(6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        AuraButton(
            if (primaryAll) "Reply all" else "Reply",
            { vm.navigate(Route.Compose(replyDraft(vm, latest, if (primaryAll) "replyAll" else "reply"))) },
            Modifier.weight(1.15f),
            small = true,
            icon = if (primaryAll) Icons.AutoMirrored.Outlined.ReplyAll else Icons.AutoMirrored.Outlined.Reply,
        )
        AuraButton(
            if (primaryAll) "Reply" else "All",
            { vm.navigate(Route.Compose(replyDraft(vm, latest, if (primaryAll) "reply" else "replyAll"))) },
            Modifier.weight(1f),
            kind = ButtonKind.Secondary,
            small = true,
            icon = if (primaryAll) Icons.AutoMirrored.Outlined.Reply else Icons.AutoMirrored.Outlined.ReplyAll,
        )
        AuraButton("Forward", { vm.navigate(Route.Compose(replyDraft(vm, latest, "forward"))) }, Modifier.weight(1.15f), kind = ButtonKind.Secondary, icon = Icons.AutoMirrored.Outlined.Forward, small = true)
    }
}

@Composable
private fun ThreadBody(vm: MainViewModel, d: ThreadDetail) {
    val c = Aura.colors
    val expanded = remember(d.threadId) { mutableStateMapOf<String, Boolean>() }
    val labelIds = d.messages.flatMap { it.labelIds }.distinct()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)) {
        Text(
            d.subject.ifBlank { "(no subject)" },
            Modifier.padding(horizontal = 6.dp, vertical = 8.dp),
            style = MaterialTheme.typography.headlineSmall,
            color = c.text,
        )
        if (labelIds.isNotEmpty()) {
            Row(Modifier.padding(horizontal = 6.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                labelIds.mapNotNull { vm.label(it) }.forEach { LabelChip(it.name, it.color) }
            }
            Spacer(Modifier.height(10.dp))
        }
        d.messages.forEachIndexed { i, m ->
            val isLast = i == d.messages.lastIndex
            // Each open message is a WebView; open the latest plus unread ones among the last three to keep this light.
            val open = expanded[m.id] ?: (isLast || (!m.seen && i >= d.messages.size - 3))
            MessageCard(vm, m, open) { expanded[m.id] = !open }
            Spacer(Modifier.height(10.dp))
        }
        // AI assist + calendar suggestion for the newest email someone else sent. They sit BELOW the email, as on
        // the web, so the message itself is the first thing you read.
        val latestIncoming = d.messages.lastOrNull { !it.isOutgoing && !it.isDraft }
        if (latestIncoming != null) {
            BriefingCard(vm, latestIncoming)
            Spacer(Modifier.height(10.dp))
            AiAssistCard(vm, latestIncoming, d.threadId, d.messages.size)
            Spacer(Modifier.height(10.dp))
            if (vm.settings.notifications.calendarSuggestions && !latestIncoming.isSpam) {
                EventSuggestionCard(vm, latestIncoming)
                Spacer(Modifier.height(10.dp))
            }
        }
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun MessageCard(vm: MainViewModel, m: MessageDetail, open: Boolean, toggle: () -> Unit) {
    val c = Aura.colors
    var allowRemote by remember(m.id) { mutableStateOf(!vm.settings.reading.blockRemoteImages) }
    var showDetails by remember(m.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().glass(corner = 20.dp).animateContentSize()) {
        Row(
            Modifier.fillMaxWidth().pressable(label = m.from.display, scaleDown = false, onClick = toggle).padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Avatar(m.from, 40.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        m.from.display + if (m.isOutgoing) " (you)" else "",
                        Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = if (!m.seen) FontWeight.Bold else FontWeight.SemiBold,
                        color = c.text,
                    )
                    Text(shortDate(m.date), style = MaterialTheme.typography.labelMedium, color = c.text2)
                }
                if (open) {
                    Text(
                        "to " + (m.to + m.cc).joinToString(", ") { if (it.address.lowercase() in vm.ownAddresses) "me" else it.display }.ifBlank { "undisclosed recipients" },
                        Modifier.pressable(label = "Details", scaleDown = false) { showDetails = !showDetails },
                        maxLines = if (showDetails) 10 else 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyMedium, color = c.text2,
                    )
                } else {
                    Text(m.snippet, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, color = c.text2)
                }
            }
        }
        if (!open) return@Column
        if (showDetails) AddressDetails(m)
        if (m.importance == "high" || m.importance == "low") {
            Row(
                Modifier.padding(horizontal = 14.dp, vertical = 2.dp).clip(RoundedCornerShape(8.dp))
                    .background(if (m.importance == "high") c.danger.copy(alpha = 0.12f) else c.fill).padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.PriorityHigh, null, Modifier.size(15.dp), tint = if (m.importance == "high") c.danger else c.text2)
                Spacer(Modifier.width(6.dp))
                Text(if (m.importance == "high") "High importance" else "Low importance", style = MaterialTheme.typography.labelMedium, color = c.text)
            }
        }
        var receiptDone by remember(m.id) { mutableStateOf(false) }
        if (m.wantsReadReceipt && !m.isOutgoing && !receiptDone) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp).clip(RoundedCornerShape(12.dp))
                    .background(c.fill).padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.MarkEmailRead, null, Modifier.size(18.dp), tint = c.text2)
                Text("${m.from.display} asked for a read receipt", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.text)
                AuraButton("Send", { com.auramail.app.ui.organize.sendReceipt(vm, m) { receiptDone = true } }, kind = ButtonKind.Ghost, small = true)
                AuraButton("Ignore", { receiptDone = true }, kind = ButtonKind.Ghost, small = true)
            }
        }
        if (m.security.pgp != "none") {
            Row(
                Modifier.padding(horizontal = 14.dp, vertical = 2.dp).clip(RoundedCornerShape(8.dp)).background(c.accentSoft).padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.Lock, null, Modifier.size(15.dp), tint = c.accentText)
                Spacer(Modifier.width(6.dp))
                Text(
                    when (m.security.pgp) {
                        "decrypted" -> "Decrypted with OpenPGP"
                        "encrypted" -> "Encrypted — can't be decrypted"
                        "signed" -> if (m.security.signatureValid == true) "Signed by ${m.security.signedBy ?: "sender"}" else "Signature not verified"
                        else -> "OpenPGP: ${m.security.pgp}"
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = c.text,
                )
            }
        }
        val (fullHtml, hasRemote) = remember(m.id, m.html, m.text) { prepareBody(vm.api, m) }
        val (mainHtml, quoted) = remember(fullHtml) { splitQuoted(fullHtml) }
        var showQuoted by remember(m.id) { mutableStateOf(false) }
        val html = if (quoted != null && !showQuoted) mainHtml else fullHtml
        if (m.isFollowUp && vm.settings.reading.showFollowUpTags || m.isDraft) {
            Row(Modifier.padding(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (m.isFollowUp && vm.settings.reading.showFollowUpTags) LabelChip("Follow-up", "violet")
                if (m.isDraft) {
                    LabelChip("Draft", "amber")
                    AuraButton("Continue editing", { vm.navigate(Route.Compose(continueDraft(m))) }, kind = ButtonKind.Ghost, icon = Icons.Outlined.Edit, small = true)
                }
            }
        }
        if (hasRemote && !allowRemote) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp).clip(RoundedCornerShape(12.dp))
                    .background(c.fill).padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.ImageNotSupported, null, Modifier.size(18.dp), tint = c.text2)
                Text("Remote images blocked", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.text)
                AuraButton("Load", { allowRemote = true }, kind = ButtonKind.Ghost, small = true)
            }
        }
        val adaptiveDark = c.dark && !Aura.look.paperBodies
        EmailWebView(
            api = vm.api,
            html = html,
            allowRemote = allowRemote,
            onMailto = { uri -> vm.navigate(Route.Compose(mailtoDraft(uri))) },
            modifier = Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 6.dp, bottom = 8.dp).clip(RoundedCornerShape(14.dp)),
            dark = adaptiveDark,
        )
        if (quoted != null) {
            AuraButton(if (showQuoted) "Hide quoted text" else "Show quoted text", { showQuoted = !showQuoted }, Modifier.padding(start = 8.dp), kind = ButtonKind.Ghost, icon = Icons.Outlined.MoreHoriz, small = true)
        }
        val files = m.attachments.filter { !it.inline || it.contentId.isNullOrBlank() || !(m.html ?: "").contains(it.contentId.trim('<', '>'), true) }
        if (files.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                files.forEach { a ->
                    Row(
                        Modifier.clip(RoundedCornerShape(12.dp)).background(c.glassStrong).border(0.8.dp, c.inputBorder, RoundedCornerShape(12.dp))
                            .pressable(label = a.filename) { vm.navigate(Route.Attachment(m.id, a)) }.padding(horizontal = 12.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Outlined.Attachment, null, Modifier.size(18.dp), tint = c.accentText)
                        Spacer(Modifier.width(8.dp))
                        Column {
                            Text(a.filename, style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(fileSize(a.size), style = MaterialTheme.typography.labelSmall, color = c.text2)
                        }
                    }
                }
            }
        }
        if (!m.isOutgoing && !m.isDraft) com.auramail.app.ui.contacts.SenderPhones(vm, m)
    }
}

@Composable
private fun AddressDetails(m: MessageDetail) {
    val c = Aura.colors
    Column(Modifier.padding(horizontal = 14.dp).padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        @Composable
        fun line(label: String, list: List<Address>) {
            if (list.isEmpty()) return
            Row {
                Text(label, Modifier.width(52.dp), style = MaterialTheme.typography.bodySmall, color = c.text2)
                Text(list.joinToString(", ") { it.full }, style = MaterialTheme.typography.bodySmall, color = c.text)
            }
        }
        line("From", listOf(m.from))
        line("To", m.to)
        line("Cc", m.cc)
        line("Bcc", m.bcc)
        line("Reply", m.replyTo)
        Row {
            Text("Date", Modifier.width(52.dp), style = MaterialTheme.typography.bodySmall, color = c.text2)
            Text(longDate(m.date), style = MaterialTheme.typography.bodySmall, color = c.text)
        }
    }
}

/** Bottom-sheet list picker (move to folder, labels). Third value = currently applied (shows a check). */
@Composable
fun PickerSheet(title: String, options: List<Triple<String, String, Boolean>>, empty: String = "Nothing to choose", onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val c = Aura.colors
    GlassSheet(onDismiss, title) {
        if (options.isEmpty()) Text(empty, style = MaterialTheme.typography.bodyLarge, color = c.text2)
        Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
            options.forEach { (id, label, on) ->
                Row(
                    Modifier.fillMaxWidth().pressable(label = label, scaleDown = false) { onPick(id) }.padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = c.text)
                    if (on) Icon(Icons.Outlined.Check, "Applied", tint = c.accentText)
                }
            }
        }
    }
}

/* ───────────── Reply / forward drafts ───────────── */

/** "Continue editing" a draft stored on the mail server: sending it removes the old draft (replacesMessageId). */
fun continueDraft(m: MessageDetail): ComposeDraft = ComposeDraft(
    mode = "new",
    accountId = m.accountId,
    to = m.to, cc = m.cc, bcc = m.bcc,
    subject = m.subject,
    rawHtml = m.html ?: m.text?.let { "<p>${escapeHtml(it).replace("\n", "<br>")}</p>" } ?: "",
    replacesMessageId = m.id,
    forwardFrom = m.id,
    // Keep the draft's files: real attachments plus inline images its body still references.
    forwardAttachments = m.attachments.filter { !it.inline || (it.contentId != null && (m.html ?: "").contains(it.contentId.trim('<', '>'))) },
)

fun quoteHeader(m: MessageDetail) = "On ${longDate(m.date)}, ${escapeHtml(m.from.full)} wrote:"

fun replyDraft(vm: MainViewModel, m: MessageDetail, mode: String): ComposeDraft {
    val own = vm.ownAddresses
    val account = vm.account(m.accountId)?.id ?: vm.accounts.firstOrNull()?.id
    val original = m.html?.takeIf { it.isNotBlank() } ?: "<div style=\"white-space:pre-wrap\">${escapeHtml(m.text ?: "")}</div>"
    return when (mode) {
        "forward" -> ComposeDraft(
            mode = "forward",
            accountId = account,
            subject = if (m.subject.startsWith("Fwd:", true)) m.subject else "Fwd: ${m.subject}",
            quotedHtml = "<p>---------- Forwarded message ----------<br>From: ${escapeHtml(m.from.full)}<br>Date: ${longDate(m.date)}<br>" +
                "Subject: ${escapeHtml(m.subject)}<br>To: ${escapeHtml(m.to.joinToString(", ") { it.full })}</p>$original",
            relatedMessageId = m.id,
            forwardFrom = m.id,
            forwardAttachments = m.attachments.filter { !it.inline },
        )
        else -> {
            val primary = (m.replyTo.ifEmpty { listOf(m.from) }).let { list ->
                if (m.isOutgoing) m.to else list
            }
            val cc = if (mode == "replyAll") (m.to + m.cc).filter { it.address.lowercase() !in own && primary.none { p -> p.address.equals(it.address, true) } } else emptyList()
            ComposeDraft(
                mode = mode,
                accountId = account,
                to = primary.filter { it.address.lowercase() !in own || m.isOutgoing },
                cc = cc.distinctBy { it.address.lowercase() },
                subject = if (m.subject.startsWith("Re:", true)) m.subject else "Re: ${m.subject}",
                quotedHtml = "<p>${quoteHeader(m)}</p><blockquote style=\"margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex\">$original</blockquote>",
                relatedMessageId = m.id,
            )
        }
    }
}

fun mailtoDraft(uri: Uri): ComposeDraft {
    val raw = uri.toString().removePrefix("mailto:")
    val addr = Uri.decode(raw.substringBefore('?'))
    val params = raw.substringAfter('?', "").split('&').filter { '=' in it }
        .associate { it.substringBefore('=').lowercase() to Uri.decode(it.substringAfter('=')) }
    val (to, _) = com.auramail.app.ui.common.parseAddresses(addr)
    val (cc, _) = com.auramail.app.ui.common.parseAddresses(params["cc"] ?: "")
    return ComposeDraft(to = to, cc = cc, subject = params["subject"] ?: "", body = params["body"] ?: "")
}
