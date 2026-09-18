package com.auramail.app.ui.notifications

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.ClearAll
import androidx.compose.material.icons.outlined.DoneAll
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.AppNotification
import com.auramail.app.data.clearNotifications
import com.auramail.app.data.markAllNotificationsRead
import com.auramail.app.data.markNotificationRead
import com.auramail.app.data.notifications
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.toneColor
import com.auramail.app.ui.mail.EventCard
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura

/** Web: features/notifications TYPE_META — icon, label and tint per notification type. */
private data class TypeMeta(val icon: ImageVector, val label: String, val tone: Tone)

private fun typeMeta(type: String) = when (type) {
    "calendar" -> TypeMeta(Icons.Outlined.CalendarMonth, "Calendar", Tone.Info)
    "send_failed" -> TypeMeta(Icons.Outlined.WarningAmber, "Send failed", Tone.Danger)
    "system" -> TypeMeta(Icons.Outlined.Info, "System", Tone.Neutral)
    else -> TypeMeta(Icons.Outlined.Email, "New email", Tone.Accent)
}

/** Notifications centre: new mail, detected events, failed sends and system notices. */
@Composable
fun NotificationsScreen(vm: MainViewModel) {
    val c = Aura.colors
    var items by remember { mutableStateOf<List<AppNotification>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableStateOf(0) }
    var confirmClear by remember { mutableStateOf(false) }

    fun publish(list: List<AppNotification>) {
        items = list
        vm.updateUnreadNotifications(list.count { !it.isRead })
    }

    // Reloads when opened, on retry and whenever SSE delivers `notification:new`.
    LaunchedEffect(reload, vm.notificationEvents) {
        runCatching { vm.api.notifications() }.onSuccess { publish(it); error = null }.onFailure { error = it.message }
    }

    fun markRead(n: AppNotification) {
        if (n.isRead) return
        items?.let { list -> publish(list.map { if (it.id == n.id) it.copy(isRead = true) else it }) }
        vm.launch { runCatching { vm.api.markNotificationRead(n.id) } }
    }

    fun open(n: AppNotification) {
        markRead(n)
        when {
            n.type == "send_failed" -> vm.navigate(Route.Outbox)
            n.threadId != null -> vm.navigate(Route.Thread(n.threadId, n.title))
        }
    }

    val list = items
    val unread = list?.count { !it.isRead } ?: 0
    Column(Modifier.fillMaxSize()) {
        GlassTopBar("Notifications", subtitle = if (unread > 0) "$unread unread" else if (list != null) "All caught up" else null, nav = NavIcon.Menu, onNav = LocalOpenDrawer.current) {
            GlassIconButton(Icons.Outlined.DoneAll, "Mark all as read", {
                publish(list.orEmpty().map { it.copy(isRead = true) })
                vm.launch("Couldn’t mark notifications as read") { vm.api.markAllNotificationsRead() }
            }, enabled = unread > 0)
            GlassIconButton(Icons.Outlined.ClearAll, "Clear all", { confirmClear = true }, enabled = !list.isNullOrEmpty())
        }
        Box(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 4.dp).glass(corner = 24.dp)) {
            when {
                list == null && error != null -> ErrorState(error!!) { reload++ }
                list == null -> LoadingState()
                list.isEmpty() -> EmptyState(Icons.Outlined.NotificationsNone, "No notifications", message = "New mail, events we spot in your email and sending problems show up here.")
                else -> LazyColumn(contentPadding = PaddingValues(vertical = 4.dp)) {
                    items(list, key = { it.id }) { n ->
                        NotificationRow(vm, n, onOpen = { open(n) })
                        Hairline(start = 64.dp)
                    }
                }
            }
        }
    }
    if (confirmClear) ConfirmDialog(
        "Clear all notifications?", "This removes every notification from the list. Your email isn’t affected.", "Clear all", danger = true,
        onDismiss = { confirmClear = false },
        onConfirm = {
            confirmClear = false
            publish(emptyList())
            vm.launch("Couldn’t clear notifications") { vm.api.clearNotifications() }
        },
    )
}

@Composable
private fun NotificationRow(vm: MainViewModel, n: AppNotification, onOpen: () -> Unit) {
    val c = Aura.colors
    val meta = typeMeta(n.type)
    val tint = if (meta.tone == Tone.Accent) c.accentText else if (meta.tone == Tone.Neutral) c.text2 else toneColor(meta.tone)
    val bg = if (meta.tone == Tone.Accent) c.accentSoft else if (meta.tone == Tone.Neutral) c.fillActive else toneColor(meta.tone).copy(alpha = 0.13f)
    val clickable = n.type == "send_failed" || n.threadId != null
    Row(
        Modifier.fillMaxWidth()
            .background(if (n.isRead) Color.Transparent else c.accentSoft.copy(alpha = c.accentSoft.alpha * 0.45f))
            .then(if (clickable) Modifier.pressable(label = n.title, scaleDown = false, onClick = onOpen) else Modifier)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Box(Modifier.size(38.dp).clip(RoundedCornerShape(11.dp)).background(bg), contentAlignment = Alignment.Center) {
            Icon(meta.icon, meta.label, Modifier.size(20.dp), tint = tint)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(meta.label, style = MaterialTheme.typography.labelMedium, color = c.text2, modifier = Modifier.weight(1f))
                Text(timeAgo(n.createdAt), style = MaterialTheme.typography.labelMedium, color = c.text2)
                if (!n.isRead) {
                    Spacer(Modifier.width(6.dp))
                    Box(Modifier.size(8.dp).clip(CircleShape).background(c.accent))
                }
            }
            Text(n.title, style = MaterialTheme.typography.bodyLarge, fontWeight = if (n.isRead) FontWeight.Medium else FontWeight.SemiBold, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (n.body.isNotBlank()) Text(n.body, style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 3, overflow = TextOverflow.Ellipsis)
            n.accountId?.let { vm.account(it) }?.takeIf { vm.accounts.size > 1 }?.let { AuraBadge(it.email, modifier = Modifier.padding(top = 2.dp)) }
            if (n.type == "send_failed") Text("Open the Outbox to retry", style = MaterialTheme.typography.labelMedium, color = c.accentText)
            n.event?.let { ev -> EventCard(vm, ev.copy(sourceMessageId = ev.sourceMessageId ?: n.messageId), Modifier.padding(top = 8.dp)) }
        }
    }
}
