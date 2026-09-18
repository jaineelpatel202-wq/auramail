package com.auramail.app.ui.mail

import android.net.Uri
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Forward
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.automirrored.outlined.ReplyAll
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.ImageNotSupported
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Report
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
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
import com.auramail.app.ui.common.CenteredLoading
import com.auramail.app.ui.common.ErrorState
import com.auramail.app.ui.common.LabelChip
import com.auramail.app.ui.common.escapeHtml
import com.auramail.app.ui.common.fileSize
import com.auramail.app.ui.common.longDate
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.theme.accent
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThreadScreen(vm: MainViewModel, route: Route.Thread, snackbar: SnackbarHostState) {
    var detail by remember { mutableStateOf<ThreadDetail?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var menu by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf<String?>(null) } // "move" | "label"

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

    fun act(action: String, folderId: String? = null, labelId: String? = null) {
        vm.threadAction(listOf(route.threadId), action, folderId, labelId)
        if (action in setOf("archive", "trash", "delete", "spam", "not_spam", "move", "unread")) vm.back()
        else reload++
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                navigationIcon = { IconButton(onClick = { vm.back() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") } },
                title = {},
                actions = {
                    IconButton(onClick = { act("archive") }) { Icon(Icons.Outlined.Archive, "Archive") }
                    IconButton(onClick = { act("trash") }) { Icon(Icons.Outlined.Delete, "Move to Trash") }
                    IconButton(onClick = { act("unread") }) { Icon(Icons.Outlined.MarkEmailUnread, "Mark unread") }
                    IconButton(onClick = { act(if (flagged) "unflag" else "flag") }) {
                        Icon(if (flagged) Icons.Filled.Star else Icons.Outlined.StarOutline, if (flagged) "Unflag" else "Flag", tint = if (flagged) Color(0xFFF59E0B) else MaterialTheme.colorScheme.onSurface)
                    }
                    IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, "More") }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        DropdownMenuItem(text = { Text("Move to…") }, leadingIcon = { Icon(Icons.Outlined.DriveFileMove, null) }, onClick = { menu = false; picker = "move" })
                        DropdownMenuItem(text = { Text("Labels…") }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Label, null) }, onClick = { menu = false; picker = "label" })
                        val isJunk = vm.folder(latest?.folderId)?.specialUse == "junk"
                        DropdownMenuItem(
                            text = { Text(if (isJunk) "Not junk" else "Report junk") },
                            leadingIcon = { Icon(Icons.Outlined.Report, null) },
                            onClick = { menu = false; act(if (isJunk) "not_spam" else "spam") },
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        bottomBar = {
            if (latest != null) {
                Row(
                    Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface).navigationBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilledTonalButton(onClick = { vm.navigate(Route.Compose(replyDraft(vm, latest, "reply"))) }, Modifier.weight(1f)) {
                        Icon(Icons.AutoMirrored.Outlined.Reply, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Reply")
                    }
                    OutlinedButton(onClick = { vm.navigate(Route.Compose(replyDraft(vm, latest, "replyAll"))) }, Modifier.weight(1f)) {
                        Icon(Icons.AutoMirrored.Outlined.ReplyAll, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("All")
                    }
                    OutlinedButton(onClick = { vm.navigate(Route.Compose(replyDraft(vm, latest, "forward"))) }, Modifier.weight(1f)) {
                        Icon(Icons.AutoMirrored.Outlined.Forward, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Forward")
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        val d = detail
        when {
            d == null && error != null -> ErrorState(error!!) { reload++ }
            d == null -> CenteredLoading()
            else -> ThreadBody(vm, d, Modifier.padding(padding))
        }
    }

    val d = detail
    if (picker == "move" && d != null) {
        val accountId = d.messages.lastOrNull()?.accountId
        val options = vm.folders.filter { it.accountId == accountId && it.selectable }
        PickerDialog("Move to", options.map { it.id to ("  ".repeat(it.depth) + it.name) }, onDismiss = { picker = null }) { id ->
            picker = null
            act("move", folderId = id)
        }
    }
    if (picker == "label" && d != null) {
        val applied = d.messages.flatMap { it.labelIds }.toSet()
        PickerDialog(
            "Labels",
            vm.labels.map { it.id to ((if (it.id in applied) "✓  " else "") + it.name) },
            empty = "No labels yet — create them in the AuraMail web app.",
            onDismiss = { picker = null },
        ) { id ->
            picker = null
            act(if (id in applied) "unlabel" else "label", labelId = id)
        }
    }
}

@Composable
private fun ThreadBody(vm: MainViewModel, d: ThreadDetail, modifier: Modifier) {
    val expanded = remember(d.threadId) { mutableStateMapOf<String, Boolean>() }
    val labelIds = d.messages.flatMap { it.labelIds }.distinct()
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)) {
        Text(
            d.subject.ifBlank { "(no subject)" },
            Modifier.padding(horizontal = 6.dp, vertical = 8.dp),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onBackground,
        )
        if (labelIds.isNotEmpty()) {
            Row(Modifier.padding(horizontal = 6.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                labelIds.mapNotNull { vm.label(it) }.forEach { LabelChip(it.name, it.color) }
            }
            Spacer(Modifier.height(8.dp))
        }
        d.messages.forEachIndexed { i, m ->
            val isLast = i == d.messages.lastIndex
            // Each open message is a WebView; open the latest plus unread ones among the last three to keep this light.
            val open = expanded[m.id] ?: (isLast || (!m.seen && i >= d.messages.size - 3))
            MessageCard(vm, m, open) { expanded[m.id] = !open }
            Spacer(Modifier.height(10.dp))
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun MessageCard(vm: MainViewModel, m: MessageDetail, open: Boolean, toggle: () -> Unit) {
    var allowRemote by remember(m.id) { mutableStateOf(!vm.settings.reading.blockRemoteImages) }
    var showDetails by remember(m.id) { mutableStateOf(false) }
    Card(
        Modifier.fillMaxWidth().animateContentSize(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = toggle).padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Avatar(m.from, 38.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        m.from.display + if (m.isOutgoing) " (you)" else "",
                        Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = if (!m.seen) FontWeight.Bold else FontWeight.SemiBold,
                    )
                    Text(shortDate(m.date), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (open) {
                    Text(
                        "to " + (m.to + m.cc).joinToString(", ") { if (it.address.lowercase() in vm.ownAddresses) "me" else it.display }.ifBlank { "undisclosed recipients" },
                        Modifier.clickable { showDetails = !showDetails },
                        maxLines = if (showDetails) 10 else 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    Text(m.snippet, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        if (!open) return@Card
        if (showDetails) AddressDetails(m)
        if (m.security.pgp != "none") {
            Row(Modifier.padding(horizontal = 14.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Lock, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(6.dp))
                Text(
                    when (m.security.pgp) {
                        "decrypted" -> "Decrypted with OpenPGP"
                        "encrypted" -> "Encrypted — can't be decrypted"
                        "signed" -> if (m.security.signatureValid == true) "Signed by ${m.security.signedBy ?: "sender"}" else "Signature not verified"
                        else -> "OpenPGP: ${m.security.pgp}"
                    },
                    style = MaterialTheme.typography.labelMedium,
                )
            }
        }
        val (html, hasRemote) = remember(m.id, m.html, m.text) { prepareBody(vm.api, m) }
        if (hasRemote && !allowRemote) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp).clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh).padding(start = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.ImageNotSupported, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Text("Remote images blocked", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.bodyMedium)
                TextButton(onClick = { allowRemote = true }) { Text("Load") }
            }
        }
        EmailWebView(
            api = vm.api,
            html = html,
            allowRemote = allowRemote,
            onMailto = { uri -> vm.navigate(Route.Compose(mailtoDraft(uri))) },
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp).clip(RoundedCornerShape(bottomStart = 18.dp, bottomEnd = 18.dp)),
        )
        val files = m.attachments.filter { !it.inline || it.contentId.isNullOrBlank() || !(m.html ?: "").contains(it.contentId.trim('<', '>'), true) }
        if (files.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                files.forEach { a ->
                    AssistChip(
                        onClick = { vm.navigate(Route.Attachment(m.id, a)) },
                        label = { Text("${a.filename} · ${fileSize(a.size)}", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        leadingIcon = { Icon(Icons.Outlined.Attachment, null, Modifier.size(18.dp)) },
                    )
                }
            }
        }
    }
}

@Composable
private fun AddressDetails(m: MessageDetail) {
    Column(Modifier.padding(horizontal = 14.dp).padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        @Composable
        fun line(label: String, list: List<Address>) {
            if (list.isEmpty()) return
            Row {
                Text(label, Modifier.width(52.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(list.joinToString(", ") { it.full }, style = MaterialTheme.typography.bodySmall)
            }
        }
        line("From", listOf(m.from))
        line("To", m.to)
        line("Cc", m.cc)
        line("Bcc", m.bcc)
        line("Reply", m.replyTo)
        Row {
            Text("Date", Modifier.width(52.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(longDate(m.date), style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
fun PickerDialog(title: String, options: List<Pair<String, String>>, empty: String = "Nothing to choose", onDismiss: () -> Unit, onPick: (String) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            if (options.isEmpty()) Text(empty)
            else Column(Modifier.verticalScroll(rememberScrollState())) {
                options.forEach { (id, label) ->
                    Text(
                        label,
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable { onPick(id) }.padding(horizontal = 8.dp, vertical = 12.dp),
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/* ───────────── Reply / forward drafts ───────────── */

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
