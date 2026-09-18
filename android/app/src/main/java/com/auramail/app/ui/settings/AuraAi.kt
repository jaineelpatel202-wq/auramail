package com.auramail.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Psychology
import androidx.compose.material.icons.outlined.School
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.automirrored.outlined.StickyNote2
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AIStatus
import com.auramail.app.data.AiPrefs
import com.auramail.app.data.GemmaModelInfo
import com.auramail.app.data.addAuraNote
import com.auramail.app.data.auraMemory
import com.auramail.app.data.deleteAuraLesson
import com.auramail.app.data.deleteAuraNote
import com.auramail.app.data.deleteGemmaModel
import com.auramail.app.data.downloadGemmaModel
import com.auramail.app.data.forgetAura
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.put

/*
 * Gemma engine panel + AuraAI memory. Mirrors client/src/features/settings/sections/AuraAI.tsx.
 */

private fun mb(n: Int): String = if (n >= 1024) "%.1f GB".format(n / 1024f) else "$n MB"

internal fun GemmaModelInfo.isDownloading(): Boolean = download?.state == "downloading" || download?.state == "verifying"

/* ───────────── Gemma (inside the engine option card) ───────────── */

@Composable
fun GemmaPanel(vm: MainViewModel, ai: AiPrefs, status: AIStatus?, onChanged: () -> Unit, saveModel: (String) -> Unit) {
    val c = Aura.colors
    val g = status?.gemma ?: return
    var busy by remember { mutableStateOf(false) }

    if (!g.runtimeInstalled.chat) {
        Callout(
            "Gemma runtime isn’t installed",
            "The optional node-llama-cpp package failed to install on this server. Redeploy, or check the build log for install errors.",
            icon = Icons.Outlined.WarningAmber,
            tone = Tone.Warning,
        )
        return
    }

    val chat = g.models.filter { it.kind == "chat" }
    val embed = g.models.firstOrNull { it.kind == "embed" }
    val selected = chat.firstOrNull { it.id == ai.gemmaModel }

    SelectField(
        chat.map { it.id to "${it.label} — ${mb(it.sizeMB)}${if (it.fits) "" else " (needs more memory)"}" },
        ai.gemmaModel,
        saveModel,
        label = "Model",
        hint = "This server can use ${mb(g.totalMemoryMB)} of memory.",
        disabledOptions = chat.filterNot { it.fits }.map { it.id }.toSet(),
    )

    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text("Status", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
        Text(
            (if (g.running) "Loaded: ${g.loaded.joinToString(", ").ifBlank { "starting" }}" else "Not loaded — starts on first use, unloads after 10 idle minutes.") +
                (if (g.cooldownMinutes > 0) " Paused ${g.cooldownMinutes} min after a crash." else ""),
            style = MaterialTheme.typography.bodyMedium,
            color = c.text2,
        )
        g.lastError?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = c.danger) }
    }

    listOfNotNull(selected, embed).forEach { m ->
        GemmaModelRow(
            m, vm.isAdmin, busy,
            onDownload = {
                busy = true
                vm.launch("Couldn’t start the download") {
                    try {
                        vm.api.downloadGemmaModel(m.id)
                        onChanged()
                    } finally {
                        busy = false
                    }
                }
            },
            onDelete = {
                busy = true
                vm.launch("Couldn’t delete the model") {
                    try {
                        vm.api.deleteGemmaModel(m.id)
                        onChanged()
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
    if (!vm.isAdmin && !(selected?.installed == true && embed?.installed == true)) {
        Text("Ask your administrator to download the models.", style = MaterialTheme.typography.bodyMedium, color = c.text2)
    }
}

@Composable
private fun GemmaModelRow(m: GemmaModelInfo, isAdmin: Boolean, busy: Boolean, onDownload: () -> Unit, onDelete: () -> Unit) {
    val c = Aura.colors
    val d = m.download
    val downloading = m.isDownloading()
    val pct = if (d != null && d.total > 0) ((d.received * 100) / d.total).toInt().coerceIn(0, 100) else 0
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.fill).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                Text(m.label, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text)
                when {
                    m.installed -> AuraBadge("Downloaded", Tone.Success)
                    downloading -> AuraBadge("$pct%", Tone.Info)
                    else -> AuraBadge("Not downloaded")
                }
            }
            Text(
                (if (m.kind == "chat") "Writes drafts, summaries and answers" else "Understands meaning — finds your similar past emails") +
                    " · ${mb(m.sizeMB)} download · ~${mb(m.ramMB)} memory",
                style = MaterialTheme.typography.bodyMedium,
                color = c.text2,
            )
            if (downloading) {
                LinearProgressIndicator(
                    progress = { pct / 100f },
                    Modifier.padding(top = 4.dp).fillMaxWidth().clip(RoundedCornerShape(4.dp)),
                    color = c.accent,
                    trackColor = c.fillActive,
                )
            }
            if (d?.state == "error" && !d.error.isNullOrBlank()) Text(d.error, style = MaterialTheme.typography.bodyMedium, color = c.danger)
        }
        if (isAdmin) {
            if (m.installed) {
                AuraButton("Delete", onDelete, kind = ButtonKind.Ghost, icon = Icons.Outlined.Delete, enabled = !busy, small = true)
            } else {
                AuraButton(if (d?.state == "error") "Retry" else "Download", onDownload, icon = Icons.Outlined.Download, enabled = !busy && !downloading && m.fits, small = true)
            }
        }
    }
}

/* ───────────── AuraAI memory ───────────── */

@Composable
fun AuraGroup(vm: MainViewModel, ai: AiPrefs, status: AIStatus?, onChanged: () -> Unit) {
    val c = Aura.colors
    val aura = rememberLoaded { vm.api.auraMemory() }
    var note by remember { mutableStateOf("") }
    var noteAccount by remember { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    var forgetting by remember { mutableStateOf(false) }
    var showLessons by remember { mutableStateOf(false) }
    val embedReady = status?.gemma?.models?.firstOrNull { it.kind == "embed" }?.installed == true
    val stats = aura.data?.stats ?: status?.aura
    val refresh = {
        aura.reload()
        onChanged()
    }
    fun accountName(id: String?): String = if (id.isNullOrBlank()) "All accounts" else vm.accounts.firstOrNull { it.id == id }?.email ?: "one account"

    GlassGroup(
        "AuraAI",
        description = "Your private assistant’s memory. It learns from mail you’ve sent and from the AI drafts you edit and send, and keeps everything encrypted on this server.",
    ) {
        ToggleRow(
            "Match past emails by meaning", ai.semanticMemory, { v -> vm.patch("ai") { put("semanticMemory", v) } },
            subtitle = if (embedReady) {
                "Uses EmbeddingGemma to find your replies to similar emails, even when the wording differs." +
                    (stats?.let { " ${it.embeddedReplies} of ${it.replies} past replies understood." } ?: "")
            } else {
                "Download EmbeddingGemma under the Gemma engine above to turn this on. Until then AuraAI matches by keywords."
            },
            icon = Icons.Outlined.Search,
        )
        Hairline()
        ToggleRow(
            "Use AuraAI memory", ai.auraMemory, { v -> vm.patch("ai") { put("auraMemory", v) } },
            subtitle = "Bring your notes and how you usually write to each sender into drafts, suggestions and Ask AI.",
            icon = Icons.Outlined.Psychology,
        )
        Hairline()
        ToggleRow(
            "Learn from AI drafts I send", ai.auraLessons, { v -> vm.patch("ai") { put("auraLessons", v) } },
            subtitle = "When you send a Gemma draft (edited or not), AuraAI keeps what you sent and reuses it for similar mail — even when no model is loaded.",
            icon = Icons.Outlined.School,
        )
    }

    GlassGroup {
        SettingRow(
            "Things AuraAI should remember",
            subtitle = "Facts it can use when writing for you — e.g. your office address, working hours, or how to sign work mail.",
            icon = Icons.AutoMirrored.Outlined.StickyNote2,
            stacked = true,
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                AuraTextField(note, { note = it.take(500) }, placeholder = "I’m out of office on Fridays", singleLine = false, maxLines = 4)
                if (vm.accounts.size > 1) {
                    SelectField(listOf("" to "All accounts") + vm.accounts.map { it.id to it.email }, noteAccount, { noteAccount = it }, label = "Applies to")
                }
                AuraButton("Remember", {
                    adding = true
                    vm.launch("Couldn’t save the note") {
                        try {
                            vm.api.addAuraNote(note.trim(), noteAccount.ifBlank { null })
                            note = ""
                            refresh()
                        } finally {
                            adding = false
                        }
                    }
                }, icon = Icons.Outlined.Add, enabled = note.isNotBlank(), loading = adding, small = true)
                aura.data?.notes?.forEach { n ->
                    MemoryItem(n.text, null, accountName(n.accountId), "Forget this note") {
                        vm.launch("Couldn’t delete it") {
                            vm.api.deleteAuraNote(n.id)
                            refresh()
                        }
                    }
                }
            }
        }
        Hairline()
        val lessons = stats?.lessons ?: 0
        SettingRow(
            "Lessons learned",
            subtitle = if (lessons > 0) "$lessons AI draft${if (lessons == 1) "" else "s"} you sent. AuraAI reuses them for similar emails."
            else "None yet — send a Gemma draft and AuraAI learns from what you sent.",
            icon = Icons.Outlined.School,
            stacked = lessons > 0,
            trailing = if (lessons == 0) null else ({
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AuraButton(if (showLessons) "Hide" else "Show", { showLessons = !showLessons }, kind = ButtonKind.Ghost, small = true)
                        AuraButton("Forget all", {
                            forgetting = true
                            vm.launch("Couldn’t clear lessons") {
                                try {
                                    vm.api.forgetAura("lessons")
                                    vm.toast("AuraAI forgot its lessons")
                                    refresh()
                                } finally {
                                    forgetting = false
                                }
                            }
                        }, kind = ButtonKind.Secondary, icon = Icons.Outlined.Delete, loading = forgetting, small = true)
                    }
                    if (showLessons) {
                        aura.data?.lessons?.forEach { l ->
                            MemoryItem(
                                (l.subject.ifBlank { "(no subject)" }) + (if (l.from.isNotBlank()) " — ${l.from}" else ""),
                                l.text,
                                "${accountName(l.accountId)} · taught by ${l.model.removePrefix("gemma:")}",
                                "Forget this lesson",
                            ) {
                                vm.launch("Couldn’t delete it") {
                                    vm.api.deleteAuraLesson(l.id)
                                    refresh()
                                }
                            }
                        }
                    }
                }
            }),
        )
    }
}

@Composable
private fun MemoryItem(title: String, body: String?, meta: String, deleteLabel: String, onDelete: () -> Unit) {
    val c = Aura.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(c.fill).padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 4.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = if (body != null) FontWeight.Medium else FontWeight.Normal, color = c.text, maxLines = if (body != null) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
            if (body != null) Text(body, style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(meta, style = MaterialTheme.typography.bodySmall, color = c.text2)
        }
        androidx.compose.foundation.layout.Spacer(Modifier.width(4.dp))
        PlainIconButton(Icons.Outlined.Delete, deleteLabel, onDelete, size = 36.dp, iconSize = 19.dp)
    }
}
