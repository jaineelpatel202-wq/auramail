package com.auramail.app.ui.compose

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Spellcheck
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AttachmentMeta
import com.auramail.app.data.CloudFile
import com.auramail.app.data.UploadedFile
import com.auramail.app.data.WritingSuggestion
import com.auramail.app.data.aiDraft
import com.auramail.app.data.aiRewrite
import com.auramail.app.data.attachFromCloud
import com.auramail.app.data.cloudFiles
import com.auramail.app.data.integrations
import com.auramail.app.data.writingCheck
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.common.fileSize
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.InlineError
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.SegmentedControl
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private val REWRITES = listOf("improve" to "Improve", "shorten" to "Shorten", "expand" to "Expand", "formal" to "More formal", "friendly" to "Friendlier", "fix_grammar" to "Fix grammar", "continue" to "Continue")

fun textToParagraphs(text: String): String = text.trim().split(Regex("\n{2,}")).joinToString("") { p ->
    "<p>" + p.split("\n").joinToString("<br>") { com.auramail.app.ui.common.escapeHtml(it) } + "</p>"
}

/** Everything after [prefix] in [full], ignoring whitespace differences; null if [full] doesn't start with it. */
fun stripPrefixIgnoringWs(full: String, prefix: String): String? {
    var i = 0
    var j = 0
    while (j < prefix.length) {
        if (prefix[j].isWhitespace()) { j++; continue }
        while (i < full.length && full[i].isWhitespace()) i++
        if (i >= full.length || full[i] != prefix[j]) return null
        i++; j++
    }
    return full.substring(i)
}

private fun looksLikeHtml(s: String) = Regex("<(p|div|br|ul|ol|li|strong|em|b|i|a)\\b", RegexOption.IGNORE_CASE).containsMatchIn(s)

/**
 * AI panel (web: AiPanel.tsx): draft with instruction/tone/length (+ attachments for context), rewrite
 * (whole draft or the selection), and the writing check with tap-to-apply.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AiPanelSheet(
    vm: MainViewModel,
    editor: EditorController,
    mode: String,
    relatedMessageId: String?,
    accountId: String?,
    relatedAttachments: List<AttachmentMeta>,
    uploadIds: List<String>,
    subjectEmpty: Boolean,
    onSubject: (String) -> Unit,
    onClose: () -> Unit,
) {
    val c = Aura.colors
    val isReply = mode == "reply" || mode == "replyAll"
    var tab by remember { mutableStateOf("draft") }
    var instruction by remember { mutableStateOf("") }
    var tone by remember { mutableStateOf(vm.settings.ai.tone) }
    var length by remember { mutableStateOf("medium") }
    val chosen = remember { mutableStateListOf<String>() }
    var busy by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var meta by remember { mutableStateOf<String?>(null) }
    var undo by remember { mutableStateOf<String?>(null) }
    val checks = remember { mutableStateListOf<WritingSuggestion>() }
    var checked by remember { mutableStateOf(false) }

    fun snapshot() { undo = editor.html }

    GlassSheet(onClose, "AI assistant") {
        SegmentedControl(listOf("draft" to "Draft", "rewrite" to "Rewrite", "check" to "Writing check"), tab, { tab = it; error = null })
        when (tab) {
            "draft" -> {
                AuraTextField(
                    instruction, { instruction = it },
                    placeholder = if (isReply) "Tell AI what to say — e.g. “Accept, suggest Thursday 3pm, ask for the agenda”" else "Tell AI what to say…",
                    singleLine = false, minLines = 2, maxLines = 5,
                )
                Text("Tone", style = MaterialTheme.typography.labelLarge, color = c.text2)
                SegmentedControl(listOf("professional" to "Professional", "friendly" to "Friendly", "concise" to "Concise", "formal" to "Formal"), tone, { tone = it }, small = true)
                Text("Length", style = MaterialTheme.typography.labelLarge, color = c.text2)
                SegmentedControl(listOf("short" to "Short", "medium" to "Medium", "long" to "Long"), length, { length = it }, small = true)
                if (relatedAttachments.isNotEmpty() && vm.settings.ai.includeAttachments) {
                    Text("Read these attachments for context", style = MaterialTheme.typography.labelLarge, color = c.text2)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        relatedAttachments.forEach { a ->
                            AuraChip(a.filename, a.id in chosen, { if (a.id in chosen) chosen.remove(a.id) else chosen.add(a.id) }, icon = Icons.Outlined.AutoAwesome)
                        }
                    }
                }
                AuraButton(if (editor.text.isBlank()) "Write draft" else "Rewrite draft from instruction", {
                    busy = "draft"; error = null
                    vm.launch {
                        try {
                            val res = vm.api.aiDraft(buildJsonObject {
                                put("mode", mode)
                                relatedMessageId?.let { put("messageId", it) }
                                accountId?.let { put("accountId", it) }
                                if (instruction.isNotBlank()) put("instruction", instruction.trim())
                                put("tone", tone)
                                put("length", length)
                                if (chosen.isNotEmpty()) put("attachmentIds", buildJsonArray { chosen.forEach { add(JsonPrimitive(it)) } })
                                if (uploadIds.isNotEmpty() && vm.settings.ai.includeAttachments) put("uploadIds", buildJsonArray { uploadIds.forEach { add(JsonPrimitive(it)) } })
                                if (editor.text.isNotBlank()) put("currentDraft", editor.text.take(50_000))
                            })
                            snapshot()
                            editor.setHtml(if (looksLikeHtml(res.html)) res.html else textToParagraphs(res.html.ifBlank { res.text }))
                            if (subjectEmpty) res.subject?.takeIf { it.isNotBlank() }?.let(onSubject)
                            meta = listOfNotNull(res.provider.ifBlank { null }, if (res.cached) "cached" else null, if (res.usedAttachments.isNotEmpty()) "${res.usedAttachments.size} file(s) read" else null).joinToString(" · ")
                        } catch (e: Exception) {
                            error = e.message ?: "Couldn’t draft"
                        } finally {
                            busy = null
                        }
                    }
                }, Modifier.fillMaxWidth(), icon = Icons.Outlined.AutoAwesome, loading = busy == "draft")
            }
            "rewrite" -> {
                Text(
                    if (editor.selection.isNotBlank()) "Rewrites your selection (${editor.selection.trim().split(Regex("\\s+")).size} words)." else "Rewrites the whole draft. Select text in the editor to rewrite just that part.",
                    style = MaterialTheme.typography.bodyMedium, color = c.text2,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    REWRITES.forEach { (action, label) ->
                        AuraButton(label, {
                            val useSel = editor.selection.isNotBlank() && action != "continue"
                            val source = if (useSel) editor.selection else editor.text
                            if (source.isBlank()) { error = "Write something first — rewrite works on your selection or the whole draft."; return@AuraButton }
                            busy = action; error = null
                            vm.launch {
                                try {
                                    val res = vm.api.aiRewrite(source, action)
                                    snapshot()
                                    when {
                                        useSel -> editor.replaceSelection(res.text.trim())
                                        action == "continue" -> {
                                            // The server may return only the continuation or the whole text — keep just the new part.
                                            val addition = stripPrefixIgnoringWs(res.text, source) ?: res.text
                                            if (addition.isNotBlank()) editor.appendHtml(textToParagraphs(addition))
                                        }
                                        else -> editor.setHtml(textToParagraphs(res.text))
                                    }
                                    meta = if (res.cached) "cached" else null
                                } catch (e: Exception) {
                                    error = e.message ?: "Rewrite failed"
                                } finally {
                                    busy = null
                                }
                            }
                        }, kind = ButtonKind.Secondary, loading = busy == action, small = true)
                    }
                }
            }
            else -> {
                LaunchedEffect(Unit) {
                    if (!checked && editor.text.isNotBlank()) {
                        busy = "check"
                        runCatching { vm.api.writingCheck(editor.text) }.onSuccess { checks.clear(); checks.addAll(it); checked = true }.onFailure { error = it.message }
                        busy = null
                    }
                }
                if (!vm.settings.ai.writingAssist) Text("The writing assistant is off in Settings → Private AI.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                when {
                    busy == "check" -> LoadingState(label = "Checking spelling, grammar and clarity…")
                    editor.text.isBlank() -> Text("Write something first.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                    checked && checks.isEmpty() -> Text("Looks good — no suggestions.", style = MaterialTheme.typography.bodyMedium, color = c.success)
                }
                if (checks.size > 1) AuraButton("Apply all (${checks.size})", {
                    snapshot()
                    checks.sortedByDescending { it.start }.forEach { editor.applySuggestion(it.original, it.replacement) }
                    checks.clear()
                }, kind = ButtonKind.Ghost, small = true)
                checks.toList().forEach { s ->
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.fill).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            AuraBadge(s.kind.replaceFirstChar { it.uppercase() }, if (s.kind == "spelling" || s.kind == "grammar") Tone.Warning else Tone.Accent)
                            Text("  ${s.message}", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = c.text2)
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(s.original, style = MaterialTheme.typography.bodyMedium, color = c.danger)
                            Text("  →  ", color = c.text2)
                            Text(s.replacement.ifBlank { "(remove)" }, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = c.success)
                            AuraButton("Apply", { editor.applySuggestion(s.original, s.replacement); checks.remove(s) }, small = true)
                        }
                    }
                }
                if (checked) AuraButton("Check again", {
                    checked = false; busy = "check"
                    vm.launch { try { checks.clear(); checks.addAll(vm.api.writingCheck(editor.text)); checked = true } finally { busy = null } }
                }, kind = ButtonKind.Secondary, icon = Icons.Outlined.Spellcheck, small = true)
            }
        }
        meta?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = c.text3) }
        InlineError(error)
        if (undo != null) AuraButton("Undo AI change", { editor.setHtml(undo ?: ""); undo = null }, kind = ButtonKind.Ghost, icon = Icons.AutoMirrored.Outlined.Undo, small = true)
    }
}

/* ───────── Cloud attachments (GET /cloud/files, POST /cloud/attach) ───────── */

@Composable
fun CloudPickerSheet(vm: MainViewModel, onPicked: (UploadedFile) -> Unit, onClose: () -> Unit) {
    val c = Aura.colors
    val state = rememberLoaded { vm.api.integrations() }
    var provider by remember { mutableStateOf<String?>(null) }
    var q by remember { mutableStateOf("") }
    var files by remember { mutableStateOf<List<CloudFile>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    GlassSheet(onClose, "Attach from cloud") {
        val s = state.data ?: run { LoadingState(); return@GlassSheet }
        val providers = listOfNotNull(
            if (s.google.connected) "google_drive" to "Google Drive" else null,
            if (s.microsoft.connected) "onedrive" to "OneDrive" else null,
            if (s.dropbox.connected) "dropbox" to "Dropbox" else null,
        )
        if (providers.isEmpty()) {
            Text("Connect Google, Microsoft or Dropbox in Settings → Calendar & cloud to attach files from them.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
            return@GlassSheet
        }
        val current = provider ?: providers.first().first
        if (providers.size > 1) SegmentedControl(providers, current, { provider = it; files = null })
        AuraTextField(q, { q = it }, placeholder = "Search files", leading = Icons.Outlined.Search)
        LaunchedEffect(current, q) {
            delay(250)
            error = null
            runCatching { vm.api.cloudFiles(current, q) }.onSuccess { files = it }.onFailure { error = it.message }
        }
        InlineError(error)
        val list = files
        if (list == null && error == null) LoadingState()
        if (list != null) {
            Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
                if (list.isEmpty()) Text("No files found.", Modifier.padding(16.dp), color = c.text2)
                list.forEachIndexed { i, f ->
                    if (i > 0) Hairline()
                    Row(
                        Modifier.fillMaxWidth().pressable(label = f.name, scaleDown = false) {
                            busy = f.id
                            vm.launch("Couldn’t attach ${f.name}") {
                                try {
                                    onPicked(vm.api.attachFromCloud(current, f.id))
                                    onClose()
                                } finally {
                                    busy = null
                                }
                            }
                        }.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        androidx.compose.material3.Icon(Icons.Outlined.Cloud, null, tint = c.accentText)
                        Column(Modifier.weight(1f).padding(start = 12.dp)) {
                            Text(f.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${fileSize(f.size)} · ${shortDate(f.modifiedAt)}", style = MaterialTheme.typography.labelSmall, color = c.text2)
                        }
                        if (busy == f.id) androidx.compose.material3.CircularProgressIndicator(Modifier.padding(start = 8.dp).size(20.dp), strokeWidth = 2.dp, color = c.accent)
                    }
                }
            }
        }
    }
}
