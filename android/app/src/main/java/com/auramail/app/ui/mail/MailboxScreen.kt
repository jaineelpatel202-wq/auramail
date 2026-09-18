package com.auramail.app.ui.mail

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.ThreadSummary
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Mailbox
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.LabelChip
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.ErrorState
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadingState
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.softShadow
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.parseHex

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MailboxScreen(vm: MainViewModel) {
    val sub = when (val b = vm.mailbox) {
        is Mailbox.FolderBox -> vm.account(vm.folder(b.folderId)?.accountId)?.email
        is Mailbox.Unified -> if (vm.accounts.size > 1) "All accounts" else vm.accounts.firstOrNull()?.email
        else -> null
    }
    val unread = vm.threads.count { it.unreadCount > 0 }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            GlassTopBar(
                title = vm.mailboxTitle(),
                subtitle = listOfNotNull(sub, if (unread > 0) "$unread unread" else null).joinToString(" · "),
                nav = NavIcon.Menu,
                onNav = LocalOpenDrawer.current,
            ) {
                GlassIconButton(Icons.Outlined.FilterList, if (vm.unreadOnly) "Show all" else "Show unread only", vm::toggleUnreadOnly, active = vm.unreadOnly)
                GlassIconButton(Icons.Outlined.Search, "Search", { vm.navigate(Route.Search()) })
            }
            PullToRefreshBox(
                isRefreshing = vm.refreshing,
                onRefresh = { vm.refresh() },
                modifier = Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 6.dp),
            ) {
                Box(Modifier.fillMaxSize().glass(corner = 24.dp)) {
                    when {
                        vm.threads.isEmpty() && vm.listLoading -> LoadingState()
                        vm.threads.isEmpty() && vm.listError != null -> ErrorState(vm.listError!!) { vm.refresh() }
                        vm.threads.isEmpty() -> EmptyList(vm)
                        else -> ThreadList(vm)
                    }
                }
            }
        }
        ComposeFab(Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(20.dp)) { vm.navigate(Route.Compose(ComposeDraft())) }
    }
}

@Composable
fun ComposeFab(modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = Aura.colors
    Row(
        modifier
            .softShadow(22.dp, c.accent.copy(alpha = 0.4f), spread = 16.dp, offsetY = 8.dp)
            .clip(RoundedCornerShape(22.dp))
            .background(Brush.linearGradient(listOf(c.accent.copy(alpha = 0.85f), c.accent)))
            .border(1.dp, Color.White.copy(alpha = 0.25f), RoundedCornerShape(22.dp))
            .pressable(label = "Compose", onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Edit, null, Modifier.size(20.dp), tint = c.onAccent)
        Spacer(Modifier.width(10.dp))
        Text("Compose", style = MaterialTheme.typography.titleSmall, color = c.onAccent)
    }
}

@Composable
private fun EmptyList(vm: MainViewModel) {
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            EmptyState(
                Icons.Outlined.Inbox,
                if (vm.unreadOnly) "No unread email" else "All caught up",
                Modifier.padding(top = 60.dp),
                message = if (vm.accounts.isEmpty()) "Link a mail account in Settings → Linked accounts to get started." else "Nothing in ${vm.mailboxTitle()}. Pull down to refresh.",
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ThreadList(vm: MainViewModel) {
    val c = Aura.colors
    val state = rememberLazyListState()
    val nearEnd by remember { derivedStateOf { state.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.let { it >= state.layoutInfo.totalItemsCount - 6 } ?: false } }
    LaunchedEffect(nearEnd, vm.threads.size) { if (nearEnd && vm.hasMore) vm.loadMore() }
    val inTrash = (vm.mailbox as? Mailbox.Unified)?.box == "trash" || vm.folder((vm.mailbox as? Mailbox.FolderBox)?.folderId)?.specialUse == "trash"

    LazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp, bottom = 110.dp)) {
        items(vm.threads, key = { it.threadId }) { t ->
            val swipe = rememberSwipeToDismissBoxState(
                confirmValueChange = { value ->
                    when (value) {
                        SwipeToDismissBoxValue.StartToEnd -> { vm.threadAction(listOf(t.threadId), "archive"); true }
                        SwipeToDismissBoxValue.EndToStart -> { vm.threadAction(listOf(t.threadId), if (inTrash) "delete" else "trash"); true }
                        else -> false
                    }
                },
            )
            SwipeToDismissBox(
                state = swipe,
                modifier = Modifier.animateItem(),
                backgroundContent = {
                    val dir = swipe.dismissDirection
                    val bg by animateColorAsState(
                        when (dir) {
                            SwipeToDismissBoxValue.StartToEnd -> c.success
                            SwipeToDismissBoxValue.EndToStart -> c.danger
                            else -> Color.Transparent
                        }, label = "swipe",
                    )
                    Row(
                        Modifier.fillMaxSize().background(bg).padding(horizontal = 24.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = if (dir == SwipeToDismissBoxValue.StartToEnd) Arrangement.Start else Arrangement.End,
                    ) {
                        if (dir == SwipeToDismissBoxValue.StartToEnd) Icon(Icons.Outlined.Archive, "Archive", tint = Color.White)
                        if (dir == SwipeToDismissBoxValue.EndToStart) Icon(Icons.Outlined.Delete, "Delete", tint = Color.White)
                    }
                },
            ) {
                ThreadRow(vm, t)
            }
        }
        if (vm.hasMore) {
            item { Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp, color = c.accent) } }
        }
    }
}

@Composable
private fun ThreadRow(vm: MainViewModel, t: ThreadSummary) {
    val c = Aura.colors
    val unread = t.unreadCount > 0
    val m = t.latest
    val showOthers = vm.mailbox.let { it is Mailbox.Unified && (it.box == "sent" || it.box == "drafts") }
    val who = if (showOthers || m.isOutgoing && t.participants.isEmpty()) {
        "To: " + (m.to.firstOrNull()?.display ?: "(no recipient)")
    } else {
        val names = t.participants.map { it.name.ifBlank { it.address.substringBefore('@') }.substringBefore(' ') }.distinct()
        when {
            names.isEmpty() -> m.from.display
            names.size <= 3 -> names.joinToString(", ")
            else -> names.take(2).joinToString(", ") + " +${names.size - 2}"
        }
    }
    val accountColor = if (vm.accounts.size > 1) vm.account(m.accountId)?.color else null
    val pad = if (Aura.compact) 9.dp else 13.dp
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (unread) c.accent.copy(alpha = if (c.dark) 0.07f else 0.04f) else Color.Transparent)
                .pressable(label = m.subject, scaleDown = false) { vm.navigate(Route.Thread(t.threadId, m.subject)) }
                .padding(start = 12.dp, end = 8.dp, top = pad, bottom = pad),
            verticalAlignment = Alignment.Top,
        ) {
            Box(Modifier.width(10.dp).padding(top = 16.dp), contentAlignment = Alignment.Center) {
                if (unread) Box(Modifier.size(8.dp).clip(CircleShape).background(c.accent))
            }
            Spacer(Modifier.width(4.dp))
            Box {
                Avatar(if (m.isOutgoing) (m.to.firstOrNull() ?: m.from) else m.from, if (Aura.compact) 38.dp else 42.dp)
                if (accountColor != null) {
                    Box(Modifier.align(Alignment.BottomEnd).size(14.dp).clip(CircleShape).background(if (c.dark) Color(0xFF1A1C24) else Color.White).padding(2.5.dp)) {
                        Box(Modifier.fillMaxSize().clip(CircleShape).background(parseHex(accountColor)))
                    }
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        who, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = if (unread) FontWeight.Bold else FontWeight.Medium,
                        color = c.text,
                    )
                    if (t.messageCount > 1) {
                        Text(
                            "${t.messageCount}",
                            Modifier.padding(horizontal = 6.dp).clip(RoundedCornerShape(6.dp)).background(c.fillActive).padding(horizontal = 6.dp, vertical = 1.dp),
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = c.text2,
                        )
                    }
                    Text(
                        shortDate(t.lastDate.takeIf { it > 0 } ?: m.date),
                        style = MaterialTheme.typography.labelMedium,
                        color = if (unread) c.accentText else c.text2,
                        fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        m.subject.ifBlank { "(no subject)" }, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                        color = c.text,
                    )
                    if (t.hasAttachments) Icon(Icons.Outlined.Attachment, "Has attachments", Modifier.padding(start = 4.dp).size(17.dp), tint = c.text2)
                    PlainIconButton(
                        if (t.flagged) Icons.Filled.Star else Icons.Outlined.StarOutline,
                        if (t.flagged) "Unflag" else "Flag",
                        { vm.threadAction(listOf(t.threadId), if (t.flagged) "unflag" else "flag") },
                        size = 30.dp, iconSize = 19.dp,
                        tint = if (t.flagged) c.star else c.text3,
                    )
                }
                Text(
                    m.snippet, maxLines = if (Aura.compact) 1 else 2, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.text2,
                )
                val tags = t.labelIds.mapNotNull { vm.label(it) }
                val followUp = t.isFollowUp && vm.settings.reading.showFollowUpTags
                if (tags.isNotEmpty() || followUp) {
                    Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (followUp) LabelChip("Follow-up", "violet")
                        tags.take(3).forEach { LabelChip(it.name, it.color) }
                        if (tags.size > 3) Text("+${tags.size - 3}", style = MaterialTheme.typography.labelMedium, color = c.text2)
                    }
                }
            }
        }
        Hairline(start = 70.dp)
    }
}
