package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ForwardToInbox
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.DivertLogEntry
import com.auramail.app.data.clearDiverts
import com.auramail.app.data.diverts
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.longDate
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.StatusPill
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura

fun divertTone(status: String) = when (status) {
    "sent" -> Tone.Success
    "failed" -> Tone.Danger
    "sending" -> Tone.Info
    "queued" -> Tone.Accent
    "skipped" -> Tone.Warning
    else -> Tone.Neutral
}

/** Every email auto-forwarded by a filter's "Forward to…" action (GET /filters/diverts). */
@Composable
fun DivertLogScreen(vm: MainViewModel, filterId: String?, filterName: String?) {
    val c = Aura.colors
    val log = rememberLoaded { vm.api.diverts() }
    var confirmClear by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    SettingsPage(vm, SettingsId.Filters, title = "Divert log",
        description = if (filterName != null) "Emails forwarded by “$filterName”." else "Every email your filters forwarded to another address, newest first.") {
        Callout("An audit trail of where your mail went", "Forwarding happens as mail arrives, from the account it arrived in. Entries can only be cleared once they’re more than 30 days old.", icon = Icons.AutoMirrored.Outlined.ForwardToInbox)
        LoadedContent(log, "the divert log") { all ->
            val list = if (filterId != null) all.filter { it.filterId == filterId } else all
            GlassCard {
                if (list.isEmpty()) EmptyState(Icons.AutoMirrored.Outlined.ForwardToInbox, "Nothing forwarded yet", message = "When a filter with “Forward to…” matches new mail, it’s listed here.")
                list.forEachIndexed { i, e ->
                    if (i > 0) Hairline()
                    DivertRow(vm, e)
                }
            }
            if (all.isNotEmpty() && filterId == null) {
                AuraButton("Clear entries older than 30 days", { confirmClear = true }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.Outlined.DeleteSweep)
            }
        }
    }
    if (confirmClear) {
        ConfirmDialog("Clear old entries?", "Only entries older than 30 days are removed — newer ones stay as an audit trail.", "Clear", busy = busy,
            onDismiss = { confirmClear = false },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t clear the log") {
                    try {
                        val r = vm.api.clearDiverts()
                        vm.toast(if (r.removed > 0) "Removed ${r.removed} old entr${if (r.removed == 1) "y" else "ies"}" else "Nothing older than 30 days to remove")
                        log.reload()
                        confirmClear = false
                    } finally {
                        busy = false
                    }
                }
            })
    }
}

@Composable
private fun DivertRow(vm: MainViewModel, e: DivertLogEntry) {
    val c = Aura.colors
    Column(
        Modifier.fillMaxWidth()
            .then(if (e.threadId != null) Modifier.pressable(label = e.subject, scaleDown = false) { vm.navigate(Route.Thread(e.threadId, e.subject)) } else Modifier)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(e.subject.ifBlank { "(no subject)" }, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            StatusPill(e.status.replaceFirstChar { it.uppercase() }, divertTone(e.status))
        }
        Text("From ${e.from.display} → ${e.forwardedTo}", style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text("${e.filterName.ifBlank { "Deleted filter" }} · ${timeAgo(e.createdAt)}" + (e.sentAt?.let { " · sent ${longDate(it)}" } ?: ""), style = MaterialTheme.typography.labelMedium, color = c.text2)
        e.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = c.danger) }
        if (e.threadId == null) Text("The original email has been deleted.", style = MaterialTheme.typography.labelSmall, color = c.text3)
    }
}
