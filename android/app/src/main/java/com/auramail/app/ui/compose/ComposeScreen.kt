package com.auramail.app.ui.compose

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.material.icons.automirrored.outlined.FormatListBulleted
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FormatBold
import androidx.compose.material.icons.outlined.FormatClear
import androidx.compose.material.icons.outlined.FormatItalic
import androidx.compose.material.icons.outlined.FormatListNumbered
import androidx.compose.material.icons.outlined.FormatQuote
import androidx.compose.material.icons.outlined.FormatUnderlined
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.PriorityHigh
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AttachmentMeta
import com.auramail.app.data.AttachmentRef
import com.auramail.app.data.DraftRequest
import com.auramail.app.data.ForwardRef
import com.auramail.app.data.SendRequest
import com.auramail.app.data.UploadRef
import com.auramail.app.data.createDraft
import com.auramail.app.data.deleteDraft
import com.auramail.app.data.updateDraft
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.common.fileSize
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
import com.auramail.app.ui.design.TextPromptDialog
import com.auramail.app.ui.mail.EmailWebView
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

private data class PendingFile(val key: String, val name: String, val size: Long, val ref: AttachmentRef?, val error: String? = null)

/** Signature choice: follow the default, a specific signature, or none. */
private const val SIG_NONE = "none"

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComposeScreen(vm: MainViewModel, draft: ComposeDraft) {
    val c = Aura.colors
    val scope = rememberCoroutineScope()
    var accountId by remember { mutableStateOf(draft.accountId ?: vm.settings.sending.defaultAccountId?.takeIf { vm.account(it) != null } ?: vm.accounts.firstOrNull()?.id) }
    val to = remember { RecipientState(draft.to) }
    val cc = remember { RecipientState(draft.cc) }
    val bcc = remember { RecipientState(draft.bcc) }
    var showCc by remember { mutableStateOf(draft.cc.isNotEmpty() || draft.bcc.isNotEmpty()) }
    var subject by remember { mutableStateOf(draft.subject) }
    val editor = remember { EditorController(draft.rawHtml ?: draft.initialHtml ?: if (draft.body.isNotBlank()) textToParagraphs(draft.body) else "") }
    var includeQuote by remember { mutableStateOf(true) }
    var sending by remember { mutableStateOf(false) }
    var accountMenu by remember { mutableStateOf(false) }
    var overflow by remember { mutableStateOf(false) }
    var confirmDiscard by remember { mutableStateOf(false) }
    var aiOpen by remember { mutableStateOf(draft.openAi) }
    var cloudOpen by remember { mutableStateOf(false) }
    var linkPrompt by remember { mutableStateOf(false) }
    var encrypt by remember { mutableStateOf(draft.encrypt ?: vm.settings.sending.encryptByDefault) }
    var sign by remember { mutableStateOf(draft.sign ?: false) }
    var importance by remember { mutableStateOf("normal") }
    var readReceipt by remember { mutableStateOf(false) }
    var extraSheet by remember { mutableStateOf<String?>(null) } // "schedule" | "templates" | "importance"
    var draftId by remember { mutableStateOf(draft.draftId) }
    var saveStatus by remember { mutableStateOf<String?>(null) }
    /** True once the user changed anything. A pre-filled composer (reply, forward, suggested reply) isn't saved until then. */
    var edited by remember { mutableStateOf(false) }
    val files = remember {
        mutableStateListOf<PendingFile>().apply {
            draft.forwardFrom?.let { mid ->
                draft.forwardAttachments.forEach { add(PendingFile("f-${it.id}", it.filename, it.size, ForwardRef(mid, it.id))) }
            }
            draft.carried.forEachIndexed { i, ref -> add(PendingFile("c-$i", "Attached file ${i + 1}", -1, ref)) }
        }
    }
    val isReply = draft.mode == "reply" || draft.mode == "replyAll"
    // Continued drafts and cancelled sends already contain their signature and quote.
    val continuing = draft.rawHtml != null
    val available = vm.signatures.filter { it.accountId == null || it.accountId == accountId }
    val defaultSig = available.firstOrNull { if (isReply) it.isDefaultReply else it.isDefaultNew }
    var sigChoice by remember { mutableStateOf<String?>(null) } // null = follow the default for this account
    val signature = if (continuing) null else when (sigChoice) {
        SIG_NONE -> null
        null -> defaultSig
        else -> available.firstOrNull { it.id == sigChoice }
    }
    var sigMenu by remember { mutableStateOf(false) }
    var relatedAttachments by remember { mutableStateOf<List<AttachmentMeta>>(emptyList()) }
    LaunchedEffect(draft.relatedMessageId) {
        draft.relatedMessageId?.let { id -> runCatching { vm.api.message(id) }.onSuccess { m -> relatedAttachments = m.attachments.filter { !it.inline } } }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        uris.forEach { uri ->
            val key = "u-$uri-${System.nanoTime()}"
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

    fun bodyHtml(): String = buildString {
        append(editor.html)
        if (signature != null) append("<br><div class=\"am-signature\">${signature.html}</div>")
        if (!continuing && includeQuote && draft.quotedHtml != null) append("<br>").append(draft.quotedHtml)
    }

    fun hasContent() = editor.text.isNotBlank() || files.any { it.ref is UploadRef } ||
        (draft.mode == "new" && (to.list.isNotEmpty() || cc.list.isNotEmpty() || bcc.list.isNotEmpty() || subject.isNotBlank()))

    /* ───── Autosave to AuraMail drafts (POST/PUT /drafts), a couple of seconds after the last change ───── */
    suspend fun saveDraft(): Boolean {
        if (!edited || !hasContent() || sending) return true
        saveStatus = "Saving…"
        val req = DraftRequest(
            accountId = accountId, to = to.list.toList(), cc = cc.list.toList(), bcc = bcc.list.toList(), subject = subject,
            html = bodyHtml(), text = editor.text, mode = draft.mode, relatedMessageId = draft.relatedMessageId,
            attachments = files.mapNotNull { it.ref }, encrypt = encrypt, sign = sign,
        )
        return try {
            val id = draftId
            val saved = if (id != null) runCatching { vm.api.updateDraft(id, accountId, req) }.getOrElse { e ->
                if (e is com.auramail.app.data.ApiException && e.status == 404) vm.api.createDraft(accountId, req) else throw e
            } else vm.api.createDraft(accountId, req)
            draftId = saved.id
            saveStatus = "Draft saved"
            true
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            saveStatus = "Couldn’t save draft"
            false
        }
    }
    LaunchedEffect(Unit) {
        var first = true
        snapshotFlow { listOf(editor.version, subject, to.list.size, cc.list.size, bcc.list.size, files.size, accountId, encrypt, sign, sigChoice) }
            .collectLatest {
                if (first) { first = false; return@collectLatest }
                edited = true
                delay(2_500)
                saveDraft()
            }
    }

    fun close() {
        if (sending) return
        if (!edited || !hasContent()) { vm.back(); return }
        // Keep what you wrote: save to Drafts and close (Discard is in the ⋯ menu).
        scope.launch {
            if (saveDraft()) { vm.toast("Saved to Drafts"); vm.back() } else confirmDiscard = true
        }
    }

    fun send(sendAt: Long? = null) {
        val acct = accountId ?: return vm.toast("Link a mail account first (Settings → Linked accounts)")
        if (!to.commit() || !cc.commit() || !bcc.commit()) return vm.toast("Check the highlighted address")
        if (to.list.isEmpty() && cc.list.isEmpty() && bcc.list.isEmpty()) return vm.toast("Add at least one recipient")
        if (files.any { it.ref == null && it.error == null }) return vm.toast("Wait for attachments to finish uploading")
        sending = true
        vm.send(
            SendRequest(
                accountId = acct, to = to.list.toList(), cc = cc.list.toList(), bcc = bcc.list.toList(), subject = subject,
                html = bodyHtml(), text = editor.text, mode = draft.mode, relatedMessageId = draft.relatedMessageId,
                attachments = files.mapNotNull { it.ref },
                encrypt = if (encrypt) true else null, sign = if (sign) true else null,
                draftId = draftId, replacesMessageId = draft.replacesMessageId,
                sendAt = sendAt,
                importance = importance.takeIf { it != "normal" },
                readReceipt = if (readReceipt) true else null,
            ),
            onFailed = { sending = false; vm.toast(it) },
            onQueued = { vm.back() },
        )
    }

    BackHandler { close() }

    Column(Modifier.fillMaxSize().imePadding()) {
        GlassTopBar(
            when (draft.mode) { "reply" -> "Reply"; "replyAll" -> "Reply all"; "forward" -> "Forward"; else -> if (draftId != null || draft.replacesMessageId != null) "Draft" else "New email" },
            subtitle = saveStatus,
            nav = NavIcon.Close,
            onNav = ::close,
        ) {
            GlassIconButton(Icons.Outlined.AutoAwesome, "AI assistant", { aiOpen = true }, active = aiOpen)
            Box {
                GlassIconButton(Icons.Outlined.MoreVert, "More", { overflow = true })
                DropdownMenu(overflow, { overflow = false }, shape = RoundedCornerShape(16.dp), containerColor = if (c.dark) Color(0xFF22252E) else Color.White) {
                    DropdownMenuItem(text = { Text("Attach files") }, leadingIcon = { Icon(Icons.Outlined.AttachFile, null) }, onClick = { overflow = false; picker.launch(arrayOf("*/*")) })
                    DropdownMenuItem(text = { Text("Attach from cloud") }, leadingIcon = { Icon(Icons.Outlined.Cloud, null) }, onClick = { overflow = false; cloudOpen = true })
                    DropdownMenuItem(text = { Text("Schedule send…") }, leadingIcon = { Icon(Icons.Outlined.Schedule, null) }, onClick = { overflow = false; extraSheet = "schedule" })
                    DropdownMenuItem(text = { Text("Insert template…") }, leadingIcon = { Icon(Icons.Outlined.Description, null) }, onClick = { overflow = false; extraSheet = "templates" })
                    DropdownMenuItem(
                        text = { Text("Importance: " + importance.replaceFirstChar { it.uppercase() }) },
                        leadingIcon = { Icon(Icons.Outlined.PriorityHigh, null, tint = if (importance == "high") c.danger else c.text2) },
                        onClick = { overflow = false; extraSheet = "importance" },
                    )
                    DropdownMenuItem(
                        text = { Text("Request read receipt") },
                        leadingIcon = { Icon(Icons.Outlined.MarkEmailRead, null) },
                        trailingIcon = { if (readReceipt) Icon(Icons.Outlined.Check, "On", tint = c.accentText) },
                        onClick = { overflow = false; readReceipt = !readReceipt },
                    )
                    DropdownMenuItem(text = { Text("Discard draft", color = c.danger) }, leadingIcon = { Icon(Icons.Outlined.Delete, null, tint = c.danger) }, onClick = { overflow = false; confirmDiscard = true })
                }
            }
            AuraButton("Send", { send() }, loading = sending, icon = Icons.AutoMirrored.Outlined.Send, small = true)
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            GlassCard {
                Box {
                    Row(
                        Modifier.fillMaxWidth().clickable(enabled = vm.accounts.size > 1) { accountMenu = true }.padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("From", Modifier.width(48.dp), color = c.text2, style = MaterialTheme.typography.bodyMedium)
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
                RecipientField(vm, "To", to) {
                    if (!showCc) AuraButton("Cc/Bcc", { showCc = true }, Modifier.padding(top = 6.dp), kind = ButtonKind.Ghost, small = true)
                }
                if (showCc) {
                    Hairline()
                    RecipientField(vm, "Cc", cc)
                    Hairline()
                    RecipientField(vm, "Bcc", bcc)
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
                                (f.ref as? UploadRef)?.takeIf { f.key.startsWith("u-") }?.let { ref -> scope.launch { runCatching { vm.api.execute(okhttp3.Request.Builder().url(vm.api.url("/uploads/${ref.uploadId}")).delete().build()) } } }
                            }, size = 30.dp, iconSize = 16.dp)
                        }
                    }
                }
            }
            GlassCard {
                FormatToolbar(editor) { linkPrompt = true }
                Hairline(start = 0.dp)
                RichEditor(editor, if (isReply) "Write your reply" else "Write your email", Modifier.fillMaxWidth())
            }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!continuing && available.isNotEmpty()) Box {
                    AuraChip(signature?.let { "Signature: ${it.name}" } ?: "No signature", signature != null, { sigMenu = true }, icon = Icons.Outlined.Draw)
                    DropdownMenu(sigMenu, { sigMenu = false }, shape = RoundedCornerShape(16.dp), containerColor = if (c.dark) Color(0xFF22252E) else Color.White) {
                        DropdownMenuItem(text = { Text("No signature") }, onClick = { sigChoice = SIG_NONE; sigMenu = false })
                        available.forEach { s -> DropdownMenuItem(text = { Text(s.name + if (s.id == defaultSig?.id) " (default)" else "") }, onClick = { sigChoice = s.id; sigMenu = false }) }
                    }
                }
                AuraChip("Encrypt", encrypt, { encrypt = !encrypt }, icon = Icons.Outlined.Lock)
                AuraChip("Sign", sign, { sign = !sign }, icon = Icons.Outlined.Verified)
                if (draft.quotedHtml != null && !continuing) {
                    AuraChip(if (draft.mode == "forward") "Forwarded message" else "Original message", includeQuote, { includeQuote = !includeQuote }, icon = Icons.Outlined.FormatQuote)
                }
            }
            if (encrypt) Text("Encrypted with OpenPGP when every recipient has a public key (Settings → Encryption).", style = MaterialTheme.typography.bodySmall, color = c.text2)
            signature?.let {
                EmailWebView(vm.api, "<div style=\"color:#4b5160\">${it.html}</div>", allowRemote = true, onMailto = {}, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)))
            }
            val preview = draft.quotedHtml?.takeIf { includeQuote && !continuing }
            if (preview != null) {
                EmailWebView(vm.api, preview, allowRemote = false, onMailto = {}, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)))
            }
        }
    }

    if (aiOpen) {
        AiPanelSheet(
            vm, editor, draft.mode, draft.relatedMessageId, accountId, relatedAttachments,
            uploadIds = files.mapNotNull { (it.ref as? UploadRef)?.uploadId },
            subjectEmpty = subject.isBlank(),
            onSubject = { subject = it },
            onClose = { aiOpen = false },
        )
    }
    if (cloudOpen) {
        CloudPickerSheet(vm, onPicked = { up -> files.add(PendingFile("cloud-${up.id}", up.filename, up.size, UploadRef(up.id))) }, onClose = { cloudOpen = false })
    }
    if (linkPrompt) {
        TextPromptDialog("Insert link", "Address", "", "Link", placeholder = "https://example.com or name@example.com",
            validate = { if (it.isBlank()) "Enter an address" else null },
            onDismiss = { linkPrompt = false },
            onConfirm = { v ->
                val href = if (Regex("^(https?:|mailto:|tel:)", RegexOption.IGNORE_CASE).containsMatchIn(v)) v else if (v.contains('@')) "mailto:$v" else "https://$v"
                editor.link(href, editor.selection.ifBlank { v })
                linkPrompt = false
            })
    }
    when (extraSheet) {
        "schedule" -> com.auramail.app.ui.organize.TimeSheet("Schedule send", com.auramail.app.ui.organize.schedulePresets(), onDismiss = { extraSheet = null }) { at -> send(at) }
        "importance" -> com.auramail.app.ui.mail.PickerSheet(
            "Importance",
            listOf(Triple("high", "High", importance == "high"), Triple("normal", "Normal", importance == "normal"), Triple("low", "Low", importance == "low")),
            onDismiss = { extraSheet = null },
        ) { importance = it; extraSheet = null }
        "templates" -> com.auramail.app.ui.mail.PickerSheet(
            "Insert template",
            vm.settings.templates.map { Triple(it.id, it.name.ifBlank { it.subject.ifBlank { "Untitled" } }, false) },
            empty = "No templates yet. Add them in Settings → Templates.",
            onDismiss = { extraSheet = null },
        ) { id ->
            extraSheet = null
            vm.settings.templates.firstOrNull { it.id == id }?.let { t ->
                if (editor.text.isBlank()) editor.setHtml(t.html) else editor.appendHtml(t.html)
                if (subject.isBlank() && t.subject.isNotBlank()) subject = t.subject
            }
        }
    }
    if (confirmDiscard) {
        ConfirmDialog(
            title = "Discard this email?",
            message = if (draftId != null) "The saved draft is deleted too." else "What you wrote will be lost.",
            confirmLabel = "Discard",
            danger = true,
            dismissLabel = "Keep editing",
            onConfirm = {
                confirmDiscard = false
                draftId?.let { id -> vm.launch { vm.api.deleteDraft(id) } }
                vm.back()
            },
            onDismiss = { confirmDiscard = false },
        )
    }
}

@Composable
private fun FormatToolbar(editor: EditorController, onLink: () -> Unit) {
    val c = Aura.colors
    @Composable
    fun tool(icon: ImageVector, label: String, active: Boolean = false, onClick: () -> Unit) {
        Box(Modifier.padding(2.dp).clip(RoundedCornerShape(10.dp)).background(if (active) c.accentSoft else Color.Transparent)) {
            PlainIconButton(icon, label, onClick, size = 38.dp, iconSize = 20.dp, tint = if (active) c.accentText else c.text2)
        }
    }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        tool(Icons.Outlined.FormatBold, "Bold", editor.bold) { editor.command("bold") }
        tool(Icons.Outlined.FormatItalic, "Italic", editor.italic) { editor.command("italic") }
        tool(Icons.Outlined.FormatUnderlined, "Underline", editor.underline) { editor.command("underline") }
        tool(Icons.AutoMirrored.Outlined.FormatListBulleted, "Bulleted list", editor.bulleted) { editor.command("insertUnorderedList") }
        tool(Icons.Outlined.FormatListNumbered, "Numbered list", editor.numbered) { editor.command("insertOrderedList") }
        tool(Icons.Outlined.Link, "Insert link", onClick = onLink)
        tool(Icons.Outlined.FormatQuote, "Quote") { editor.quote() }
        tool(Icons.Outlined.FormatClear, "Clear formatting") { editor.clearFormatting() }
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
) {
    val c = Aura.colors
    BasicTextField(
        value, onChange, modifier.fillMaxWidth(),
        textStyle = style.copy(color = c.text),
        singleLine = true,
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

