package com.auramail.app.ui.organize

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.PlaylistAdd
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.CleaningServices
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.EditCalendar
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.GppMaybe
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material.icons.outlined.Unsubscribe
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.auramail.app.data.MessageDetail
import com.auramail.app.data.ThreadDetail
import com.auramail.app.data.ThreadState
import com.auramail.app.data.blockSender
import com.auramail.app.data.createTask
import com.auramail.app.data.emlSource
import com.auramail.app.data.ignoreConversation
import com.auramail.app.data.reportPhishing
import com.auramail.app.data.sendReadReceipt
import com.auramail.app.data.sweep
import com.auramail.app.data.translate
import com.auramail.app.data.unsubscribe
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassSheet
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.theme.Aura
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/* ───────────── Time presets (client/src/features/organize/organizeApi.ts) ───────────── */

data class TimePreset(val label: String, val at: Long)

private fun at(daysFromNow: Int, hour: Int, now: Calendar = Calendar.getInstance()): Long =
    (now.clone() as Calendar).apply {
        add(Calendar.DAY_OF_YEAR, daysFromNow)
        set(Calendar.HOUR_OF_DAY, hour); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis

/** JS getDay(): 0 = Sunday … 6 = Saturday. */
private fun jsDay(now: Calendar) = now.get(Calendar.DAY_OF_WEEK) - 1

private fun daysToMonday(now: Calendar): Int = ((8 - jsDay(now)) % 7).let { if (it == 0) 7 else it }

/** Later today, Tomorrow, This weekend, Next week — as Outlook offers. */
fun snoozePresets(now: Calendar = Calendar.getInstance()): List<TimePreset> {
    val out = mutableListOf<TimePreset>()
    val later = (now.clone() as Calendar).apply { add(Calendar.HOUR_OF_DAY, 3); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
    if (later.get(Calendar.HOUR_OF_DAY) < 21 && later.get(Calendar.DAY_OF_YEAR) == now.get(Calendar.DAY_OF_YEAR)) out += TimePreset("Later today", later.timeInMillis)
    out += TimePreset("Tomorrow", at(1, 8, now))
    val day = jsDay(now)
    if (day in 1..4) out += TimePreset("This weekend", at(6 - day, 8, now))
    out += TimePreset("Next week", at(daysToMonday(now), 8, now))
    return out
}

/** Today, Tomorrow, This week, Next week — flag due dates (end of day 17:00). */
fun duePresets(now: Calendar = Calendar.getInstance()): List<TimePreset> {
    val day = jsDay(now)
    return listOfNotNull(
        TimePreset("Today", at(0, 17, now)),
        TimePreset("Tomorrow", at(1, 17, now)),
        if (day in 1..4) TimePreset("This week", at((5 - day + 7) % 7, 17, now)) else null,
        TimePreset("Next week", at(daysToMonday(now), 17, now)),
    )
}

/** Tomorrow morning, tomorrow afternoon, Monday morning — Outlook's schedule-send choices. */
fun schedulePresets(now: Calendar = Calendar.getInstance()): List<TimePreset> = listOf(
    TimePreset("Tomorrow morning", at(1, 8, now)),
    TimePreset("Tomorrow afternoon", at(1, 13, now)),
    TimePreset("Monday morning", at(daysToMonday(now), 8, now)),
)

fun formatWhen(ms: Long): String = SimpleDateFormat("EEE d MMM, HH:mm", Locale.getDefault()).format(Date(ms))

/** The phone's own date then time pickers; calls [onPick] with a future time. */
fun pickDateTime(ctx: Context, onPick: (Long) -> Unit) {
    val now = Calendar.getInstance()
    val start = (now.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, 1); set(Calendar.HOUR_OF_DAY, 9); set(Calendar.MINUTE, 0) }
    DatePickerDialog(ctx, { _, y, m, d ->
        TimePickerDialog(ctx, { _, h, min ->
            val chosen = Calendar.getInstance().apply { set(y, m, d, h, min, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis
            if (chosen > System.currentTimeMillis()) onPick(chosen)
        }, start.get(Calendar.HOUR_OF_DAY), 0, android.text.format.DateFormat.is24HourFormat(ctx)).show()
    }, start.get(Calendar.YEAR), start.get(Calendar.MONTH), start.get(Calendar.DAY_OF_MONTH)).apply {
        datePicker.minDate = now.timeInMillis - 1000
    }.show()
}

/** A time menu: presets with their times, then "Choose a date and time", then an optional Clear. */
@Composable
fun TimeSheet(title: String, presets: List<TimePreset>, onDismiss: () -> Unit, clearLabel: String? = null, onClear: (() -> Unit)? = null, onPick: (Long) -> Unit) {
    val c = Aura.colors
    val ctx = LocalContext.current
    GlassSheet(onDismiss, title) {
        Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
            presets.forEachIndexed { i, p ->
                if (i > 0) Hairline()
                SheetRow(p.label, Icons.Outlined.Schedule, trailing = formatWhen(p.at)) { onDismiss(); onPick(p.at) }
            }
            Hairline()
            SheetRow("Choose a date and time", Icons.Outlined.EditCalendar) {
                onDismiss()
                pickDateTime(ctx, onPick)
            }
            if (onClear != null) {
                Hairline()
                SheetRow(clearLabel ?: "Clear", Icons.Outlined.Close, tint = c.danger) { onDismiss(); onClear() }
            }
        }
    }
}

@Composable
fun SheetRow(label: String, icon: ImageVector, trailing: String? = null, tint: androidx.compose.ui.graphics.Color? = null, onClick: () -> Unit) {
    val c = Aura.colors
    Row(
        Modifier.fillMaxWidth().pressable(label = label, scaleDown = false, onClick = onClick).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = tint ?: c.text2)
        Spacer(Modifier.width(14.dp))
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = tint ?: c.text)
        if (trailing != null) Text(trailing, style = MaterialTheme.typography.labelMedium, color = c.text2)
    }
}

/* ───────────── Organise a conversation (thread "More" → Organize) ───────────── */

private val LANGUAGES = listOf("English", "Spanish", "French", "German", "Italian", "Portuguese", "Polish", "Romanian", "Gujarati", "Hindi", "Punjabi", "Urdu", "Arabic", "Chinese")

/**
 * Outlook's organising actions for one conversation: pin, snooze, flag due date, To Do, ignore, sweep, block,
 * unsubscribe, report phishing, translate and share the original .eml. [state] comes from the list when known.
 */
@Composable
fun OrganizeSheet(vm: MainViewModel, d: ThreadDetail, state: ThreadState?, onDismiss: () -> Unit, onLeave: () -> Unit, onChanged: () -> Unit, start: String? = null) {
    val c = Aura.colors
    val ctx = LocalContext.current
    var sub by remember { mutableStateOf(start) }
    val latest = d.messages.lastOrNull() ?: return
    val incoming = d.messages.lastOrNull { !it.isOutgoing && !it.isDraft }
    val sender = incoming?.from
    val pinned = state?.pinned == true
    val snoozed = (state?.snoozedUntil ?: 0) > System.currentTimeMillis()

    if (sub == null) {
        GlassSheet(onDismiss, "Organize") {
            Column(Modifier.fillMaxWidth().heightIn(max = 560.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
                    SheetRow(if (pinned) "Unpin" else "Pin to top", Icons.Outlined.PushPin) {
                        onDismiss(); vm.setThreadState(listOf(d.threadId), pinned = !pinned, message = if (pinned) "Unpinned" else "Pinned to the top")
                    }
                    Hairline()
                    if (snoozed) SheetRow("Unsnooze", Icons.Outlined.Schedule, trailing = formatWhen(state!!.snoozedUntil!!)) {
                        onDismiss(); vm.setThreadState(listOf(d.threadId), unsnooze = true, message = "Back in your inbox"); onChanged()
                    } else SheetRow("Snooze…", Icons.Outlined.Schedule) { sub = "snooze" }
                    Hairline()
                    SheetRow("Flag with due date…", Icons.Outlined.Flag, trailing = state?.dueAt?.let { "Due " + formatWhen(it) }) { sub = "due" }
                    Hairline()
                    SheetRow("Add to To Do", Icons.AutoMirrored.Outlined.PlaylistAdd) {
                        onDismiss()
                        vm.launch("Couldn’t add the task") {
                            vm.api.createTask(d.subject.ifBlank { "Follow up" }, messageId = latest.id, threadId = d.threadId)
                            vm.toast("Added to To Do")
                        }
                    }
                }
                Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
                    SheetRow("Ignore conversation", Icons.Outlined.NotificationsOff) { sub = "ignore" }
                    if (incoming != null && sender != null) {
                        Hairline()
                        SheetRow("Sweep email from ${sender.display}…", Icons.Outlined.CleaningServices) { sub = "sweep" }
                        Hairline()
                        SheetRow("Block sender…", Icons.Outlined.Block) { sub = "block" }
                        Hairline()
                        SheetRow("Unsubscribe", Icons.Outlined.Unsubscribe) {
                            onDismiss()
                            vm.launch("Couldn’t unsubscribe") {
                                val r = vm.api.unsubscribe(incoming.id)
                                when (r.method) {
                                    "one-click", "email" -> vm.toast("Unsubscribed. You shouldn’t get more of these.")
                                    "link" -> r.url?.takeIf { it.startsWith("https://") || it.startsWith("http://") }?.let { url ->
                                        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                                    } ?: vm.toast("This sender doesn’t offer a way to unsubscribe")
                                    else -> vm.toast("This sender doesn’t offer a way to unsubscribe")
                                }
                            }
                        }
                        Hairline()
                        SheetRow("Report phishing", Icons.Outlined.GppMaybe, tint = c.danger) { sub = "phishing" }
                    }
                }
                Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
                    if (incoming != null) {
                        SheetRow("Translate…", Icons.Outlined.Translate) { sub = "translate" }
                        Hairline()
                    }
                    SheetRow("Share original (.eml)", Icons.Outlined.IosShare) {
                        onDismiss()
                        vm.launch("Couldn’t get the original email") { shareEml(ctx, vm.api.emlSource(latest.id), d.subject) }
                    }
                }
            }
        }
    }

    when (sub) {
        "snooze" -> TimeSheet("Snooze until", snoozePresets(), onDismiss = onDismiss) { t ->
            vm.setThreadState(listOf(d.threadId), snoozeUntil = t, message = "Snoozed until ${formatWhen(t)}")
            onLeave()
        }
        "due" -> TimeSheet("Flag, due", duePresets(), onDismiss = onDismiss, clearLabel = "Clear due date", onClear = if (state?.dueAt != null) ({
            vm.setThreadState(listOf(d.threadId), clearDue = true, message = "Due date cleared"); onChanged()
        }) else null) { t ->
            // A due date flags the conversation too, as in Outlook.
            vm.setThreadState(listOf(d.threadId), dueAt = t, message = "Due ${formatWhen(t)}")
            if (d.messages.none { it.flagged }) vm.threadAction(listOf(d.threadId), "flag")
            onChanged()
        }
        "ignore" -> ConfirmDialog(
            "Ignore this conversation?", "It moves to Trash, and replies to it go straight there too.", "Ignore",
            danger = true, onDismiss = onDismiss,
            onConfirm = {
                onDismiss()
                vm.launch("Couldn’t ignore the conversation") {
                    vm.api.ignoreConversation(d.threadId, true)
                    vm.toastAction("Conversation ignored", "Undo") { vm.launch { vm.api.ignoreConversation(d.threadId, false); vm.refresh(silent = true) } }
                    vm.refresh(silent = true)
                }
                onLeave()
            },
        )
        "sweep" -> if (incoming != null) SweepSheet(vm, incoming, onDismiss, onLeave)
        "block" -> if (incoming != null) BlockSheet(vm, incoming, onDismiss, onLeave)
        "phishing" -> if (incoming != null) ConfirmDialog(
            "Report this email as phishing?",
            "It moves to Junk, the sender is blocked" + if (vm.settings.phishingReportAddress.isNotBlank()) ", and it’s forwarded to ${vm.settings.phishingReportAddress}." else ".",
            "Report", danger = true, onDismiss = onDismiss,
            onConfirm = {
                onDismiss()
                vm.launch("Couldn’t report it") {
                    val r = vm.api.reportPhishing(listOf(incoming.id))
                    vm.toast(if (r.forwardedTo != null) "Reported to ${r.forwardedTo} and moved to Junk" else "Moved to Junk and sender blocked")
                    vm.refresh(silent = true)
                }
                onLeave()
            },
        )
        "translate" -> if (incoming != null) TranslateSheet(vm, incoming, onDismiss)
    }
}

@Composable
private fun SweepSheet(vm: MainViewModel, m: MessageDetail, onDismiss: () -> Unit, onLeave: () -> Unit) {
    var always by remember { mutableStateOf(false) }
    fun run(action: String, keepLatest: Boolean) {
        onDismiss()
        vm.launch("Couldn’t sweep") {
            val r = vm.api.sweep(m.id, action, keepLatest, always)
            vm.toast("Swept ${r.affected} email${if (r.affected == 1) "" else "s"}" + if (always) " — future ones too" else "")
            vm.refresh(silent = true)
        }
        onLeave()
    }
    GlassSheet(onDismiss, "Sweep email from ${m.from.display}") {
        Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
            SheetRow("Archive all from this sender", Icons.Outlined.CleaningServices) { run("archive", false) }
            Hairline()
            SheetRow("Delete all from this sender", Icons.Outlined.CleaningServices) { run("trash", false) }
            Hairline()
            SheetRow("Keep the newest, delete the rest", Icons.Outlined.CleaningServices) { run("trash", true) }
        }
        Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
            ToggleRow("Also do this to future email", always, { always = it }, subtitle = "Creates a filter for ${m.from.address}.")
        }
    }
}

@Composable
private fun BlockSheet(vm: MainViewModel, m: MessageDetail, onDismiss: () -> Unit, onLeave: () -> Unit) {
    val domain = m.from.address.substringAfter('@', "")
    fun run(wholeDomain: Boolean) {
        onDismiss()
        vm.launch("Couldn’t block") {
            val r = vm.api.blockSender(m.id, wholeDomain)
            vm.toast("Blocked ${r.entry ?: m.from.address}. Their email now goes to Junk.")
            vm.refresh(silent = true)
        }
        onLeave()
    }
    GlassSheet(onDismiss, "Block sender") {
        Column(Modifier.fillMaxWidth().glass(corner = 18.dp, shadow = false)) {
            SheetRow("Block ${m.from.address}", Icons.Outlined.Block) { run(false) }
            if (domain.isNotBlank()) {
                Hairline()
                SheetRow("Block everyone at @$domain", Icons.Outlined.Block) { run(true) }
            }
        }
        Text("Manage blocked senders in Settings → Blocked senders.", style = MaterialTheme.typography.bodySmall, color = Aura.colors.text2)
    }
}

@Composable
private fun TranslateSheet(vm: MainViewModel, m: MessageDetail, onDismiss: () -> Unit) {
    val c = Aura.colors
    var language by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    GlassSheet(onDismiss, if (language == null) "Translate into" else "Translated into $language") {
        val lang = language
        if (lang == null) {
            Column(Modifier.fillMaxWidth().heightIn(max = 460.dp).verticalScroll(rememberScrollState()).glass(corner = 18.dp, shadow = false)) {
                LANGUAGES.forEachIndexed { i, l ->
                    if (i > 0) Hairline()
                    SheetRow(l, Icons.Outlined.Translate) {
                        language = l
                        busy = true
                        vm.launch("Couldn’t translate (it uses your private AI)") {
                            try {
                                result = vm.api.translate(m.id, l).text
                            } finally {
                                busy = false
                            }
                        }
                    }
                }
            }
            Text("Translation runs on your own private AI; the email never leaves your server.", style = MaterialTheme.typography.bodySmall, color = c.text2)
        } else {
            Column(Modifier.fillMaxWidth().heightIn(max = 520.dp).verticalScroll(rememberScrollState()).glass(corner = 18.dp, shadow = false).padding(16.dp)) {
                when {
                    busy -> Text("Translating…", style = MaterialTheme.typography.bodyLarge, color = c.text2)
                    result != null -> Text(result!!, style = MaterialTheme.typography.bodyLarge, color = c.text)
                    else -> Text("No translation.", style = MaterialTheme.typography.bodyLarge, color = c.text2)
                }
            }
            AuraButton("Other language", { language = null; result = null }, kind = ButtonKind.Secondary, small = true)
        }
    }
}

/** Shares the original email as a .eml file from the app cache (wiped on the next start). */
fun shareEml(ctx: Context, source: String, subject: String) {
    val dir = File(ctx.cacheDir, "open").apply { mkdirs() }
    val name = subject.replace(Regex("[\\\\/:*?\"<>|\\r\\n\\t]+"), " ").trim().take(80).ifBlank { "email" }
    val file = File(dir, "$name.eml").apply { writeText(source) }
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
    val share = Intent(Intent.ACTION_SEND).setType("message/rfc822").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    ctx.startActivity(Intent.createChooser(share, "Share “$name”").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

/** Sends the read receipt a sender asked for (only when the user agrees). */
fun sendReceipt(vm: MainViewModel, m: MessageDetail, done: () -> Unit) {
    vm.launch("Couldn’t send the read receipt") {
        vm.api.sendReadReceipt(m.id)
        vm.toast("Read receipt sent")
        done()
    }
}
