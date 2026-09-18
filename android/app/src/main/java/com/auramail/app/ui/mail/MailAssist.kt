package com.auramail.app.ui.mail

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Place
import androidx.compose.material.icons.outlined.Summarize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.auramail.app.data.AISummary
import com.auramail.app.data.CalendarEventDraft
import com.auramail.app.data.MessageDetail
import com.auramail.app.data.createCalendarEvent
import com.auramail.app.data.eventIcs
import com.auramail.app.data.extractEvent
import com.auramail.app.data.suggestions
import com.auramail.app.data.summarize
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** AI assist (web: AiAssist.tsx): summary + key points + action items, smart replies, "Draft reply with AI". */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AiAssistCard(vm: MainViewModel, message: MessageDetail, threadId: String, messageCount: Int) {
    val c = Aura.colors
    var open by remember { mutableStateOf(true) }
    var summaryRequested by remember { mutableStateOf(false) }
    var summary by remember { mutableStateOf<AISummary?>(null) }
    var summaryError by remember { mutableStateOf<String?>(null) }
    var summarizing by remember { mutableStateOf(false) }
    val suggestionsEnabled = vm.settings.ai.smartSuggestions && !message.isOutgoing && !message.isDraft && !message.isSpam
    val suggestions = if (suggestionsEnabled) rememberLoaded(message.id) { vm.api.suggestions(message.id) } else null

    fun summarize() {
        open = true; summaryRequested = true; summarizing = true; summaryError = null
        vm.launch {
            try {
                summary = if (messageCount > 1) vm.api.summarize(threadId, null) else vm.api.summarize(null, message.id)
            } catch (e: Exception) {
                summaryError = e.message ?: "Couldn’t summarize"
            } finally {
                summarizing = false
            }
        }
    }

    Column(Modifier.fillMaxWidth().glass(corner = 20.dp).padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(28.dp).clip(RoundedCornerShape(8.dp)).background(c.accentSoft), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.AutoAwesome, null, Modifier.size(17.dp), tint = c.accentText)
            }
            Spacer(Modifier.width(10.dp))
            Text("AI assist", Modifier.weight(1f).pressable(label = "AI assist", scaleDown = false) { open = !open }, style = MaterialTheme.typography.titleSmall, color = c.text)
            PlainIconButton(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, if (open) "Collapse" else "Expand", { open = !open }, size = 34.dp)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AuraButton("Summarize", ::summarize, kind = ButtonKind.Secondary, icon = Icons.Outlined.Summarize, loading = summarizing, small = true)
            AuraButton("Draft reply with AI", { vm.navigate(Route.Compose(replyDraft(vm, message, "reply").copy(openAi = true))) }, kind = ButtonKind.Secondary, icon = Icons.Outlined.EditNote, small = true)
        }
        if (!open) return@Column
        if (summaryRequested) {
            val s = summary
            when {
                summarizing && s == null -> Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = c.accent)
                    Text("  Reading the conversation…", style = MaterialTheme.typography.bodyMedium, color = c.text2)
                }
                summaryError != null -> Text("Couldn’t summarize: $summaryError", style = MaterialTheme.typography.bodyMedium, color = c.danger)
                s != null -> Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.fill).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(s.summary, style = MaterialTheme.typography.bodyMedium, color = c.text)
                    if (s.keyPoints.isNotEmpty()) {
                        Text("Key points", style = MaterialTheme.typography.labelLarge, color = c.text2)
                        s.keyPoints.forEach { Text("•  $it", style = MaterialTheme.typography.bodyMedium, color = c.text) }
                    }
                    if (s.actionItems.isNotEmpty()) {
                        Text("Action items", style = MaterialTheme.typography.labelLarge, color = c.text2)
                        s.actionItems.forEach { Text("☐  $it", style = MaterialTheme.typography.bodyMedium, color = c.text) }
                    }
                }
            }
        }
        if (suggestions != null) {
            Text("Suggested replies", style = MaterialTheme.typography.labelLarge, color = c.text2)
            val items = suggestions.data?.suggestions.orEmpty()
            when {
                suggestions.loading && suggestions.data == null -> Text("Thinking of replies…", style = MaterialTheme.typography.bodySmall, color = c.text2)
                suggestions.error != null -> Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Suggestions unavailable right now.", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = c.text2)
                    AuraButton("Retry", { suggestions.reload() }, kind = ButtonKind.Ghost, small = true)
                }
                items.isEmpty() -> Text("No suggestions for this message.", style = MaterialTheme.typography.bodySmall, color = c.text2)
                else -> FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items.forEach { s ->
                        val learned = s.source == "learned"
                        Row(
                            Modifier.widthIn(max = 300.dp).clip(RoundedCornerShape(50)).background(if (learned) c.accentSoft else c.glassStrong)
                                .border(0.8.dp, if (learned) c.accent.copy(alpha = 0.4f) else c.inputBorder, RoundedCornerShape(50))
                                .pressable(label = s.label) { vm.navigate(Route.Compose(replyDraft(vm, message, "reply").copy(body = s.text))) }
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (learned || s.source == "ai") Icon(Icons.Outlined.AutoAwesome, null, Modifier.size(14.dp), tint = c.accentText)
                            if (learned) Text(" Learned  ", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = c.accentText)
                            Text(s.label.ifBlank { s.text }, style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            if (items.any { it.source == "learned" }) Text("“Learned” suggestions come from how you replied to similar emails before.", style = MaterialTheme.typography.labelSmall, color = c.text3)
        }
    }
}

/* ───────── Calendar event detection (web: EventSuggestion.tsx) ───────── */

private fun parseWhen(iso: String): LocalDateTime? = runCatching { OffsetDateTime.parse(iso).atZoneSameInstant(ZoneId.systemDefault()).toLocalDateTime() }.getOrNull()
    ?: runCatching { LocalDateTime.parse(iso) }.getOrNull()
    ?: runCatching { LocalDate.parse(iso.take(10)).atStartOfDay() }.getOrNull()

fun formatEventWhen(ev: CalendarEventDraft): String {
    val start = parseWhen(ev.start) ?: return ev.start
    val end = ev.end.takeIf { it.isNotBlank() }?.let(::parseWhen)
    val day = DateTimeFormatter.ofPattern("EEE d MMM", Locale.getDefault())
    val dayTime = DateTimeFormatter.ofPattern("EEE d MMM, HH:mm", Locale.getDefault())
    val time = DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault())
    return when {
        ev.allDay && end != null && end.toLocalDate().minusDays(1).isAfter(start.toLocalDate()) -> "${start.format(day)} – ${end.minusSeconds(1).format(day)} · All day"
        ev.allDay -> "${start.format(day)} · All day"
        end != null && end.toLocalDate() == start.toLocalDate() -> "${start.format(dayTime)} – ${end.format(time)}"
        end != null -> "${start.format(dayTime)} – ${end.format(dayTime)}"
        else -> start.format(dayTime)
    }
}

/** "Add to calendar" card when a date/time is detected in the email. */
@Composable
fun EventSuggestionCard(vm: MainViewModel, message: MessageDetail) {
    val loaded = rememberLoaded(message.id) { vm.api.extractEvent(message.id) }
    val found = loaded.data?.event ?: return
    EventCard(vm, found.copy(sourceMessageId = found.sourceMessageId ?: message.id))
}

/** A detected calendar event with Google / Outlook / .ics actions (thread view and the notifications centre). */
@Composable
fun EventCard(vm: MainViewModel, ev: CalendarEventDraft, modifier: Modifier = Modifier, flat: Boolean = false) {
    val c = Aura.colors
    val ctx = LocalContext.current
    var busy by remember { mutableStateOf<String?>(null) }

    fun open(url: String) = runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }

    fun add(provider: String, label: String) {
        busy = provider
        vm.launch("Couldn’t add to $label") {
            try {
                val r = vm.api.createCalendarEvent(provider, ev)
                if (r.created) {
                    val link = r.htmlLink
                    if (link != null) vm.toastAction("Added to $label", "Open") { open(link) } else vm.toast("Added to $label")
                } else {
                    // Not connected (or creation failed): finish in the provider's own "new event" page.
                    open(r.templateUrl)
                }
            } finally {
                busy = null
            }
        }
    }

    fun ics() {
        busy = "ics"
        vm.launch("Couldn’t create the .ics file") {
            try {
                val text = vm.api.eventIcs(ev)
                // A temp file in the app cache (wiped on the next start) so a calendar app can import it.
                val dir = File(ctx.cacheDir, "open").apply { mkdirs() }
                val file = File(dir, "${ev.title.replace(Regex("[^\\w\\s-]+"), "").trim().ifBlank { "event" }}.ics").apply { writeText(text) }
                val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
                val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "text/calendar").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                val share = Intent(Intent.ACTION_SEND).setType("text/calendar").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                ctx.startActivity(Intent.createChooser(intent, "Add “${ev.title}” with").putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(share)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } finally {
                busy = null
            }
        }
    }

    Column(modifier.fillMaxWidth().then(if (flat) Modifier else Modifier.glass(corner = 20.dp).padding(14.dp)), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(c.accentSoft), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Event, null, Modifier.size(20.dp), tint = c.accentText)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(ev.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(formatEventWhen(ev), style = MaterialTheme.typography.bodyMedium, color = c.text2)
                ev.location?.takeIf { it.isNotBlank() }?.let {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.Place, null, Modifier.size(14.dp), tint = c.text2)
                        Text(" $it", style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AuraButton("Google", { add("google", "Google Calendar") }, Modifier.weight(1f), kind = ButtonKind.Secondary, loading = busy == "google", small = true)
            AuraButton("Outlook", { add("microsoft", "Outlook Calendar") }, Modifier.weight(1f), kind = ButtonKind.Secondary, loading = busy == "microsoft", small = true)
            AuraButton(".ics", ::ics, Modifier.weight(0.8f), kind = ButtonKind.Secondary, loading = busy == "ics", small = true)
        }
    }
}

/* ───────── Quoted text (web: emailHtml.ts markers) ───────── */

private val QUOTE_MARKERS = listOf(
    Regex("""<(div|blockquote)[^>]*class="[^"]*(gmail_quote|yahoo_quoted|protonmail_quote|moz-cite-prefix)""", RegexOption.IGNORE_CASE),
    Regex("""<blockquote[^>]*type="cite"""", RegexOption.IGNORE_CASE),
    Regex("""<div[^>]*id="(divRplyFwdMsg|appendonsend)"""", RegexOption.IGNORE_CASE),
    Regex("""-{3,}\s*Original Message\s*-{3,}""", RegexOption.IGNORE_CASE),
    Regex("""(<(p|div)[^>]*>\s*)?On [^<]{6,200}wrote:""", RegexOption.IGNORE_CASE),
    Regex("""(^|<br\s*/?>|\n)\s*&gt;\s""", RegexOption.IGNORE_CASE),
)

/** Splits an email body into (main, quoted history). Never hides everything: the main part must have visible text. */
fun splitQuoted(html: String): Pair<String, String?> {
    val cut = QUOTE_MARKERS.mapNotNull { it.find(html)?.range?.first }.minOrNull() ?: return html to null
    val main = html.substring(0, cut)
    val visible = main.replace(Regex("(?is)<(style|script|head)[^>]*>.*?</\\1>"), "").replace(Regex("<[^>]+>"), "").replace("&nbsp;", " ").trim()
    if (visible.length < 2) return html to null
    return main to html.substring(cut)
}
