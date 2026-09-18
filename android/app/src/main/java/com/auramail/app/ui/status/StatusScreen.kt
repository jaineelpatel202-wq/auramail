package com.auramail.app.ui.status

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudDownload
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Send
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AccountStatus
import com.auramail.app.data.checkStatus
import com.auramail.app.data.statuses
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.StatusPill
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.toneColor
import com.auramail.app.ui.settings.describeStatus
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex
import java.text.NumberFormat

/** Web: status/StatePill IMAP_META — label and tone per IMAP state. */
fun imapState(state: String): Pair<String, Tone> = when (state) {
    "connected" -> "Connected" to Tone.Success
    "idle" -> "Live (IDLE)" to Tone.Success
    "syncing" -> "Syncing" to Tone.Info
    "connecting" -> "Connecting" to Tone.Warning
    "error" -> "Error" to Tone.Danger
    "disabled" -> "Sync paused" to Tone.Neutral
    else -> "Disconnected" to Tone.Neutral
}

/** Web: SMTP_META. */
fun smtpState(state: String): Pair<String, Tone> = when (state) {
    "ok" -> "Ready to send" to Tone.Success
    "error" -> "Error" to Tone.Danger
    "checking" -> "Checking" to Tone.Info
    else -> "Not checked" to Tone.Neutral
}

private fun rel(at: Long?, none: String = "Never") = if (at != null && at > 0) timeAgo(at) else none
private fun nextIn(at: Long?): String {
    if (at == null || at <= 0) return "—"
    val mins = (at - System.currentTimeMillis()) / 60_000
    return when {
        mins < 1 -> "Due now"
        mins < 60 -> "in $mins min"
        mins < 48 * 60 -> "in ${mins / 60} h"
        else -> "in ${mins / 1440} days"
    }
}
private fun latency(ms: Long?) = ms?.let { "$it ms" } ?: "—"

/** Connection status per linked account (IMAP, SMTP, sync), live over SSE `status:updated` / `sync:progress`. */
@Composable
fun StatusScreen(vm: MainViewModel) {
    var fetched by remember { mutableStateOf<List<AccountStatus>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    val checking = remember { mutableStateMapOf<String, Boolean>() }

    LaunchedEffect(reload) {
        runCatching { vm.api.statuses() }.onSuccess { list ->
            fetched = list
            error = null
            // Seed the live map so later SSE progress events have a base to update.
            list.forEach { vm.liveStatus[it.accountId] = it }
        }.onFailure { error = it.message }
    }

    fun check(id: String) {
        checking[id] = true
        vm.launch("Couldn’t check the connection") {
            try {
                val s = vm.api.checkStatus(id)
                vm.liveStatus[id] = s
                vm.toast(if (s.imap.state == "error" || s.smtp.state == "error") "Check finished with errors" else "Connection looks good")
            } finally {
                checking.remove(id)
            }
        }
    }

    // Live values win over the snapshot fetched on open.
    val list = fetched?.map { vm.liveStatus[it.accountId] ?: it }
    val issues = list?.count { it.imap.state == "error" || it.smtp.state == "error" } ?: 0
    Column(Modifier.fillMaxSize()) {
        GlassTopBar(
            "Status",
            subtitle = when {
                list == null -> null
                list.isEmpty() -> "No accounts"
                issues > 0 -> if (issues == 1) "1 account needs attention" else "$issues accounts need attention"
                else -> "All accounts healthy"
            },
            nav = NavIcon.Menu, onNav = LocalOpenDrawer.current,
        ) {
            GlassIconButton(Icons.Outlined.Refresh, "Refresh", { reload++ })
        }
        when {
            list == null && error != null -> ErrorState(error!!) { reload++ }
            list == null -> LoadingState()
            list.isEmpty() -> EmptyState(Icons.Outlined.CloudOff, "No accounts linked", message = "Link a mailbox to see its connection status.", actionLabel = "Add account", onAction = { vm.navigate(Route.AccountWizard) })
            else -> Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp).padding(top = 4.dp, bottom = 24.dp).navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                list.forEach { s ->
                    val account = vm.account(s.accountId)
                    StatusCard(
                        s, syncEnabled = account?.syncEnabled ?: true, checking = checking[s.accountId] == true,
                        onCheck = { check(s.accountId) },
                        onSettings = { vm.navigate(Route.AccountDetail(s.accountId)) },
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StatusCard(s: AccountStatus, syncEnabled: Boolean, checking: Boolean, onCheck: () -> Unit, onSettings: () -> Unit) {
    val c = Aura.colors
    val overall = describeStatus(s, syncEnabled)
    Column(Modifier.fillMaxWidth().glass(corner = 22.dp).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(12.dp).clip(CircleShape).background(parseHex(s.color)))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(s.displayName.ifBlank { s.email }, style = MaterialTheme.typography.titleMedium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (s.displayName.isNotBlank()) Text(s.email, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            StatusPill(overall.label, overall.tone)
        }
        overall.detail?.takeIf { overall.tone == Tone.Danger || overall.tone == Tone.Warning }?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, color = toneColor(overall.tone), modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(toneColor(overall.tone).copy(alpha = 0.10f)).padding(10.dp))
        }

        val (imapLabel, imapTone) = imapState(s.imap.state)
        Part(Icons.Outlined.CloudDownload, "Incoming (IMAP)", s.imap.host, imapLabel, imapTone, s.imap.lastError)
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), maxItemsInEachRow = 2) {
            Metric("Latency", latency(s.imap.latencyMs), Modifier.weight(1f))
            Metric("Push (IDLE)", if (s.imap.idleSupported) "Supported" else "Polling", Modifier.weight(1f))
            Metric("Last connected", rel(s.imap.lastConnectedAt), Modifier.weight(1f))
            Metric("Last event", rel(s.imap.lastEventAt, "None yet"), Modifier.weight(1f))
        }
        Hairline(start = 0.dp)
        val (smtpLabel, smtpTone) = smtpState(if (checking) "checking" else s.smtp.state)
        Part(Icons.Outlined.Send, "Outgoing (SMTP)", s.smtp.host, smtpLabel, smtpTone, s.smtp.lastError)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Metric("Latency", latency(s.smtp.latencyMs), Modifier.weight(1f))
            Metric("Last checked", rel(s.smtp.lastCheckedAt), Modifier.weight(1f))
        }
        Hairline(start = 0.dp)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Sync, null, Modifier.size(18.dp), tint = c.text2)
            Spacer(Modifier.width(8.dp))
            Text("Sync", style = MaterialTheme.typography.titleSmall, color = c.text, modifier = Modifier.weight(1f))
        }
        val nf = NumberFormat.getIntegerInstance()
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), maxItemsInEachRow = 2) {
            Metric("Last sync", rel(s.sync.lastSyncAt), Modifier.weight(1f))
            Metric("Next sync", nextIn(s.sync.nextSyncAt), Modifier.weight(1f))
            Metric("Messages stored", nf.format(s.sync.messagesStored), Modifier.weight(1f))
            Metric("Folders", nf.format(s.sync.folderCount), Modifier.weight(1f))
        }
        val p = s.sync.progress
        if (s.sync.inProgress || s.imap.state == "syncing") {
            val pct = if (p != null && p.total > 0) p.done.toFloat() / p.total else null
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.fill).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row {
                    Text(p?.folder?.takeIf { it.isNotBlank() }?.let { "Syncing $it" } ?: "Syncing…", style = MaterialTheme.typography.labelLarge, color = c.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (p != null && p.total > 0) Text("${nf.format(p.done)} / ${nf.format(p.total)}", style = MaterialTheme.typography.labelMedium, color = c.text2)
                }
                if (pct != null) LinearProgressIndicator(progress = { pct.coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)), color = c.accent, trackColor = c.fillActive, drawStopIndicator = {})
                else LinearProgressIndicator(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)), color = c.accent, trackColor = c.fillActive)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuraButton("Check now", onCheck, Modifier.weight(1f), kind = ButtonKind.Secondary, icon = Icons.Outlined.Refresh, loading = checking, small = true)
            AuraButton("Account settings", onSettings, Modifier.weight(1f), kind = ButtonKind.Ghost, icon = Icons.Outlined.Settings, small = true)
        }
    }
}

@Composable
private fun Part(icon: ImageVector, title: String, host: String, label: String, tone: Tone, error: String?) {
    val c = Aura.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, Modifier.size(18.dp), tint = c.text2)
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = c.text)
                if (host.isNotBlank()) Text(host, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace), color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            StatusPill(label, tone)
        }
        if (!error.isNullOrBlank() && tone == Tone.Danger) Text(error, style = MaterialTheme.typography.bodySmall, color = c.danger, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun Metric(label: String, value: String, modifier: Modifier) {
    val c = Aura.colors
    Column(modifier.clip(RoundedCornerShape(12.dp)).background(c.fill).padding(horizontal = 12.dp, vertical = 8.dp)) {
        Text(label, style = MaterialTheme.typography.labelSmall, color = c.text2)
        Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
