package com.auramail.app.ui.compose

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FormatQuote
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AttachmentRef
import com.auramail.app.data.ForwardRef
import com.auramail.app.data.SendRequest
import com.auramail.app.data.UploadRef
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.common.escapeHtml
import com.auramail.app.ui.common.fileSize
import com.auramail.app.ui.common.parseAddresses
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.mail.EmailWebView
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import kotlinx.coroutines.launch

private data class PendingFile(val key: String, val name: String, val size: Long, val ref: AttachmentRef?, val error: String? = null)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComposeScreen(vm: MainViewModel, draft: ComposeDraft) {
    val scope = rememberCoroutineScope()
    val fmt: (List<com.auramail.app.data.Address>) -> String = { list -> list.joinToString(", ") { it.full } }
    var accountId by remember { mutableStateOf(draft.accountId ?: vm.settings.sending.defaultAccountId?.takeIf { vm.account(it) != null } ?: vm.accounts.firstOrNull()?.id) }
    var to by remember { mutableStateOf(fmt(draft.to)) }
    var cc by remember { mutableStateOf(fmt(draft.cc)) }
    var bcc by remember { mutableStateOf(fmt(draft.bcc)) }
    var showCc by remember { mutableStateOf(draft.cc.isNotEmpty() || draft.bcc.isNotEmpty()) }
    var subject by remember { mutableStateOf(draft.subject) }
    var body by remember { mutableStateOf(draft.body) }
    var includeQuote by remember { mutableStateOf(true) }
    var sending by remember { mutableStateOf(false) }
    var accountMenu by remember { mutableStateOf(false) }
    var confirmDiscard by remember { mutableStateOf(false) }
    val files = remember {
        mutableStateListOf<PendingFile>().apply {
            draft.forwardFrom?.let { mid ->
                draft.forwardAttachments.forEach { add(PendingFile("f-${it.id}", it.filename, it.size, ForwardRef(mid, it.id))) }
            }
        }
    }
    val isReply = draft.mode == "reply" || draft.mode == "replyAll"
    val signature = remember(accountId, vm.signatures) {
        vm.signatures.filter { it.accountId == null || it.accountId == accountId }
            .firstOrNull { if (isReply) it.isDefaultReply else it.isDefaultNew }
    }
    var useSignature by remember { mutableStateOf(draft.rawHtml == null) }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        uris.forEach { uri ->
            val key = "u-${uri}-${System.nanoTime()}"
            files.add(PendingFile(key, uri.lastPathSegment?.substringAfterLast('/') ?: "file", -1, null))
            scope.launch {
                val i = { files.indexOfFirst { it.key == key } }
                try {
                    val up = vm.api.upload(uri)
                    if (i() >= 0) files[i()] = PendingFile(key, up.filename, up.size, UploadRef(up.id))
                } catch (e: Exception) {
                    if (i() >= 0) files[i()] = files[i()].copy(error = e.message ?: "Upload failed")
                }
            }
        }
    }

    val dirty = to.isNotBlank() && draft.to.isEmpty() || body.isNotBlank() || subject != draft.subject || files.any { it.ref is UploadRef }
    fun close() {
        if (dirty && !sending) confirmDiscard = true else vm.back()
    }

    fun send() {
        val acct = accountId ?: return vm.toast("Link a mail account first (Settings → Linked accounts)")
        val (toList, badTo) = parseAddresses(to)
        val (ccList, badCc) = parseAddresses(cc)
        val (bccList, badBcc) = parseAddresses(bcc)
        val bad = badTo + badCc + badBcc
        if (bad.isNotEmpty()) return vm.toast("Check this address: ${bad.first()}")
        if (toList.isEmpty() && ccList.isEmpty() && bccList.isEmpty()) return vm.toast("Add at least one recipient")
        if (files.any { it.ref == null && it.error == null }) return vm.toast("Wait for attachments to finish uploading")
        val bodyHtml = draft.rawHtml?.let { if (body.isBlank()) it else "${textToHtml(body)}$it" } ?: buildString {
            append(textToHtml(body))
            if (useSignature && signature != null) append("<br><div class=\"am-signature\">${signature.html}</div>")
            if (includeQuote && draft.quotedHtml != null) append("<br>").append(draft.quotedHtml)
        }
        sending = true
        vm.send(
            SendRequest(
                accountId = acct, to = toList, cc = ccList, bcc = bccList, subject = subject,
                html = bodyHtml, text = body, mode = draft.mode, relatedMessageId = draft.relatedMessageId,
                attachments = files.mapNotNull { it.ref },
            ),
            onFailed = { sending = false; vm.toast(it) },
            onQueued = { vm.back() },
        )
    }

    androidx.activity.compose.BackHandler { close() }
    val c = Aura.colors

    Column(Modifier.fillMaxSize().imePadding()) {
        GlassTopBar(
            when (draft.mode) { "reply" -> "Reply"; "replyAll" -> "Reply all"; "forward" -> "Forward"; else -> "New email" },
            nav = NavIcon.Close,
            onNav = ::close,
        ) {
            GlassIconButton(Icons.Outlined.AttachFile, "Attach files", { picker.launch(arrayOf("*/*")) })
            AuraButton("Send", ::send, loading = sending, icon = Icons.AutoMirrored.Outlined.Send, small = true)
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            GlassCard {
                // From
                Box {
                    Row(
                        Modifier.fillMaxWidth().clickable(enabled = vm.accounts.size > 1) { accountMenu = true }.padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("From", Modifier.width(56.dp), color = c.text2, style = MaterialTheme.typography.bodyMedium)
                        val a = vm.account(accountId)
                        if (a != null) Box(Modifier.size(9.dp).clip(CircleShape).background(parseHex(a.color)))
                        Text(
                            a?.let { "  ${it.displayName.ifBlank { it.email }} <${it.email}>" } ?: "No account linked",
                            Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, color = c.text, style = MaterialTheme.typography.bodyLarge,
                        )
                        if (vm.accounts.size > 1) Icon(Icons.Outlined.ExpandMore, "Choose account", tint = c.text2)
                    }
                    DropdownMenu(expanded = accountMenu, onDismissRequest = { accountMenu = false }, shape = RoundedCornerShape(16.dp), containerColor = if (c.dark) Color(0xFF22252E) else Color.White) {
                        vm.accounts.forEach { a ->
                            DropdownMenuItem(text = { Text("${a.displayName.ifBlank { a.email }} · ${a.email}") }, onClick = { accountId = a.id; accountMenu = false })
                        }
                    }
                }
                Hairline()
                AddressField("To", to, { to = it }, trailing = {
                    if (!showCc) AuraButton("Cc/Bcc", { showCc = true }, kind = ButtonKind.Ghost, small = true)
                })
                if (showCc) {
                    Hairline()
                    AddressField("Cc", cc, { cc = it })
                    Hairline()
                    AddressField("Bcc", bcc, { bcc = it })
                }
                Hairline()
                BareField(subject, { subject = it }, "Subject", Modifier.padding(horizontal = 16.dp, vertical = 14.dp), MaterialTheme.typography.titleMedium, KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
            }
            if (files.isNotEmpty()) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    files.forEach { f ->
                        Row(
                            Modifier.clip(RoundedCornerShape(12.dp)).background(c.glassStrong).border(0.8.dp, if (f.error != null) c.danger else c.inputBorder, RoundedCornerShape(12.dp))
                                .padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (f.ref == null && f.error == null) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp, color = c.accent)
                            else Icon(Icons.Outlined.AttachFile, null, Modifier.size(16.dp), tint = c.text2)
                            Spacer(Modifier.width(6.dp))
                            Text(
                                when {
                                    f.error != null -> "${f.name} — ${f.error}"
                                    f.ref == null -> "Uploading ${f.name}…"
                                    f.size >= 0 -> "${f.name} · ${fileSize(f.size)}"
                                    else -> f.name
                                },
                                Modifier.widthIn(max = 220.dp),
                                maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge,
                                color = if (f.error != null) c.danger else c.text,
                            )
                            PlainIconButton(Icons.Outlined.Close, "Remove", {
                                files.removeAll { it.key == f.key }
                                (f.ref as? UploadRef)?.let { ref -> scope.launch { runCatching { vm.api.execute(okhttp3.Request.Builder().url(vm.api.url("/uploads/${ref.uploadId}")).delete().build()) } } }
                            }, size = 30.dp, iconSize = 16.dp)
                        }
                    }
                }
            }
            GlassCard {
                BareField(
                    body, { body = it }, "Write your email",
                    Modifier.fillMaxWidth().heightIn(min = 240.dp).padding(16.dp),
                    MaterialTheme.typography.bodyLarge,
                    KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    singleLine = false,
                )
            }
            if ((signature != null && draft.rawHtml == null) || (draft.quotedHtml != null && draft.rawHtml == null)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (signature != null && draft.rawHtml == null) {
                        AuraChip("Signature: ${signature.name}", useSignature, { useSignature = !useSignature }, icon = Icons.Outlined.Draw)
                    }
                    if (draft.quotedHtml != null && draft.rawHtml == null) {
                        AuraChip(if (draft.mode == "forward") "Include forwarded message" else "Include original message", includeQuote, { includeQuote = !includeQuote }, icon = Icons.Outlined.FormatQuote)
                    }
                }
            }
            val preview = draft.rawHtml ?: draft.quotedHtml?.takeIf { includeQuote }
            if (preview != null) {
                EmailWebView(vm.api, preview, allowRemote = false, onMailto = {}, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)))
            }
        }
    }

    if (confirmDiscard) {
        ConfirmDialog(
            title = "Discard this email?",
            message = "Drafts aren't saved on this phone.",
            confirmLabel = "Discard",
            danger = true,
            dismissLabel = "Keep editing",
            onConfirm = { confirmDiscard = false; vm.back() },
            onDismiss = { confirmDiscard = false },
        )
    }
}

@Composable
private fun BareField(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier,
    style: TextStyle,
    options: KeyboardOptions = KeyboardOptions.Default,
    singleLine: Boolean = true,
) {
    val c = Aura.colors
    BasicTextField(
        value, onChange, modifier,
        textStyle = style.copy(color = c.text),
        singleLine = singleLine,
        cursorBrush = SolidColor(c.accent),
        keyboardOptions = options,
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Text(placeholder, style = style, color = c.text3)
                inner()
            }
        },
    )
}

@Composable
private fun AddressField(label: String, value: String, onChange: (String) -> Unit, trailing: @Composable (() -> Unit)? = null) {
    val c = Aura.colors
    Row(Modifier.fillMaxWidth().padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.padding(start = 16.dp).width(56.dp), color = c.text2, style = MaterialTheme.typography.bodyMedium)
        BareField(value, onChange, "", Modifier.weight(1f).padding(vertical = 14.dp), MaterialTheme.typography.bodyLarge, KeyboardOptions(keyboardType = KeyboardType.Email))
        trailing?.invoke()
    }
}

private fun textToHtml(text: String): String =
    if (text.isBlank()) "" else text.split("\n").joinToString("<br>") { escapeHtml(it) }.let { "<div>$it</div>" }
