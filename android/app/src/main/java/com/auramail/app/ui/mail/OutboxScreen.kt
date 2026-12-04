package com.auramail.app.ui.mail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Outbox
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.OutboxItem
import com.auramail.app.data.cancelSendRequest
import com.auramail.app.data.outbox
import com.auramail.app.data.retrySend
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.StatusPill
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import kotlinx.coroutines.delay
import com.auramail.app.data.sendNow

fun outboxTone(status: String) = when (status) {
    "sent" -> Tone.Success
    "failed" -> Tone.Danger
    "sending" -> Tone.Info
    "queued" -> Tone.Accent
    else -> Tone.Neutral
}

/** Outgoing mail (GET /send/outbox): retry failed sends, cancel ones still waiting. */
@Composable
fun OutboxScreen(vm: MainViewModel) {
    val c = Aura.colors
    val items = rememberLoaded { vm.api.outbox() }
    // Live while open: queued/sending items change within seconds.
    LaunchedEffect(items) {
        while (true) {
            delay(4_000)
            if (items.data?.any { it.status == "queued" || it.status == "sending" } == true) runCatching { vm.api.outbox() }.onSuccess { items.data = it }
        }
    }
    Column(Modifier.fillMaxSize()) {
        GlassTopBar("Outbox", subtitle = "Recently sent and waiting mail", onNav = { vm.back() }) {
            GlassIconButton(Icons.Outlined.Refresh, "Refresh", { items.reload() })
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 24.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            LoadedContent(items, "the outbox") { list ->
                GlassCard {
                    if (list.isEmpty()) EmptyState(Icons.Outlined.Outbox, "Nothing in the outbox", message = "Mail you send waits here during the undo window, and failed sends stay here so you can retry them.")
                    list.forEachIndexed { i, o ->
                        if (i > 0) Hairline()
                        OutboxRow(vm, o) { items.reload() }
                    }
                }
            }
        }
    }
}

@Composable
private fun OutboxRow(vm: MainViewModel, o: OutboxItem, reload: () -> Unit) {
    val c = Aura.colors
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            vm.account(o.accountId)?.let { Box(Modifier.size(9.dp).clip(CircleShape).background(parseHex(it.color))); Spacer(Modifier.width(8.dp)) }
            Text(o.subject.ifBlank { "(no subject)" }, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            StatusPill(if (o.scheduled && o.status == "queued") "Scheduled" else o.status.replaceFirstChar { it.uppercase() }, outboxTone(o.status))
        }
        Text("To " + o.to.joinToString { it.display }.ifBlank { "—" }, style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(
            when (o.status) {
                "queued" -> when {
                    o.scheduled -> "Scheduled for ${com.auramail.app.ui.common.longDate(o.sendAt)}"
                    o.sendAt > System.currentTimeMillis() -> "Sends ${timeAgo(o.sendAt)}"
                    else -> "Sending shortly"
                }
                "sent" -> "Sent ${shortDate(o.sendAt)}"
                else -> "Created ${shortDate(o.createdAt)}"
            },
            style = MaterialTheme.typography.labelMedium, color = c.text2,
        )
        o.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = c.danger) }
        if (o.status == "failed" || o.status == "queued") {
            Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (o.status == "failed") AuraButton("Retry", {
                    vm.launch("Couldn’t retry") { vm.api.retrySend(o.id); vm.toast("Sending again"); reload() }
                }, small = true)
                if (o.status == "queued" && o.scheduled) AuraButton("Send now", {
                    vm.launch("Couldn’t send it now") { vm.api.sendNow(o.id); vm.toast("Sending now"); reload() }
                }, small = true)
                if (o.status == "queued") AuraButton(if (o.scheduled) "Cancel" else "Cancel send", {
                    vm.launch("Couldn’t cancel") {
                        val r = vm.api.cancelSendRequest(o.id)
                        vm.toast(if (r.ok) "Sending cancelled" else r.reason ?: "Too late — already sent")
                        reload()
                    }
                }, kind = ButtonKind.Secondary, small = true)
            }
        }
    }
}
