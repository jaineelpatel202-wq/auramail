package com.auramail.app.ui.mail

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.AllInbox
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Attachment
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Drafts
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Logout
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.Report
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.material3.SnackbarHost
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Folder
import com.auramail.app.data.ThreadSummary
import com.auramail.app.ui.ComposeDraft
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Mailbox
import com.auramail.app.ui.Route
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.common.ErrorState
import com.auramail.app.ui.common.shortDate
import com.auramail.app.ui.theme.accent
import com.auramail.app.ui.theme.parseHex
import kotlinx.coroutines.launch

fun mailboxIcon(box: String): ImageVector = when (box) {
    "inbox" -> Icons.Outlined.Inbox
    "unread" -> Icons.Outlined.MarkEmailUnread
    "flagged" -> Icons.Outlined.StarOutline
    "sent" -> Icons.AutoMirrored.Outlined.Send
    "drafts" -> Icons.Outlined.Drafts
    "archive" -> Icons.Outlined.Archive
    "junk" -> Icons.Outlined.Report
    "trash" -> Icons.Outlined.Delete
    else -> Icons.Outlined.AllInbox
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MailboxScreen(vm: MainViewModel, snackbar: SnackbarHostState) {
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val scroll = TopAppBarDefaults.enterAlwaysScrollBehavior()

    ModalNavigationDrawer(
        drawerState = drawer,
        drawerContent = {
            MailDrawer(vm) { action ->
                scope.launch { drawer.close() }
                action()
            }
        },
    ) {
        Scaffold(
            modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
            snackbarHost = { SnackbarHost(snackbar) },
            topBar = {
                TopAppBar(
                    scrollBehavior = scroll,
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawer.open() } }) { Icon(Icons.Outlined.Menu, "Open folders") }
                    },
                    title = {
                        Column {
                            Text(vm.mailboxTitle(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            val sub = when (val b = vm.mailbox) {
                                is Mailbox.FolderBox -> vm.account(vm.folder(b.folderId)?.accountId)?.email
                                is Mailbox.Unified -> if (vm.accounts.size > 1) "All accounts" else vm.accounts.firstOrNull()?.email
                                else -> null
                            }
                            if (sub != null) Text(sub, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                        }
                    },
                    actions = {
                        IconButton(onClick = vm::toggleUnreadOnly) {
                            Icon(
                                Icons.Outlined.FilterList, if (vm.unreadOnly) "Show all" else "Show unread only",
                                tint = if (vm.unreadOnly) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                            )
                        }
                        IconButton(onClick = { vm.navigate(Route.Search) }) { Icon(Icons.Outlined.Search, "Search") }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = MaterialTheme.colorScheme.background,
                        scrolledContainerColor = MaterialTheme.colorScheme.surfaceContainer,
                    ),
                )
            },
            floatingActionButton = {
                ExtendedFloatingActionButton(
                    onClick = { vm.navigate(Route.Compose(ComposeDraft())) },
                    icon = { Icon(Icons.Outlined.Edit, null) },
                    text = { Text("Compose") },
                )
            },
            containerColor = MaterialTheme.colorScheme.background,
        ) { padding ->
            PullToRefreshBox(
                isRefreshing = vm.refreshing,
                onRefresh = { vm.refresh() },
                modifier = Modifier.fillMaxSize().padding(padding),
            ) {
                when {
                    vm.threads.isEmpty() && vm.listLoading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    vm.threads.isEmpty() && vm.listError != null -> ErrorState(vm.listError!!) { vm.refresh() }
                    vm.threads.isEmpty() -> EmptyList(vm)
                    else -> ThreadList(vm)
                }
            }
        }
    }
}

@Composable
private fun EmptyList(vm: MainViewModel) {
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            Column(Modifier.fillMaxWidth().padding(top = 120.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Icons.Outlined.Inbox, null, Modifier.size(56.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(12.dp))
                Text(if (vm.unreadOnly) "No unread email" else "Nothing here", style = MaterialTheme.typography.titleMedium)
                Text("Pull down to refresh", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ThreadList(vm: MainViewModel) {
    val state = rememberLazyListState()
    val nearEnd by remember { derivedStateOf { state.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.let { it >= state.layoutInfo.totalItemsCount - 6 } ?: false } }
    LaunchedEffect(nearEnd, vm.threads.size) { if (nearEnd && vm.hasMore) vm.loadMore() }
    val inTrash = (vm.mailbox as? Mailbox.Unified)?.box == "trash" || vm.folder((vm.mailbox as? Mailbox.FolderBox)?.folderId)?.specialUse == "trash"

    LazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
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
                            SwipeToDismissBoxValue.StartToEnd -> Color(0xFF15803D)
                            SwipeToDismissBoxValue.EndToStart -> Color(0xFFC62828)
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
            item { Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp) } }
        }
    }
}

@Composable
private fun ThreadRow(vm: MainViewModel, t: ThreadSummary) {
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
    Row(
        Modifier
            .fillMaxWidth()
            .background(if (unread) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.background)
            .clickable { vm.navigate(Route.Thread(t.threadId, m.subject)) }
            .padding(start = 14.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box {
            Avatar(if (m.isOutgoing) (m.to.firstOrNull() ?: m.from) else m.from, 42.dp)
            if (accountColor != null) {
                Box(Modifier.align(Alignment.BottomEnd).size(13.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surface).padding(2.dp)) {
                    Box(Modifier.fillMaxSize().clip(CircleShape).background(parseHex(accountColor)))
                }
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (unread) Box(Modifier.padding(end = 6.dp).size(8.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary))
                Text(
                    who, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = if (unread) FontWeight.Bold else FontWeight.Medium,
                )
                if (t.messageCount > 1) {
                    Text(
                        "${t.messageCount}",
                        Modifier.padding(horizontal = 6.dp).clip(RoundedCornerShape(6.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).padding(horizontal = 6.dp, vertical = 1.dp),
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
                Text(
                    shortDate(t.lastDate.takeIf { it > 0 } ?: m.date),
                    style = MaterialTheme.typography.labelMedium,
                    color = if (unread) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    m.subject.ifBlank { "(no subject)" }, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (t.hasAttachments) Icon(Icons.Outlined.Attachment, "Has attachments", Modifier.size(18.dp).padding(start = 4.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                IconButton(
                    onClick = { vm.threadAction(listOf(t.threadId), if (t.flagged) "unflag" else "flag") },
                    modifier = Modifier.size(30.dp),
                ) {
                    Icon(
                        if (t.flagged) Icons.Filled.Star else Icons.Outlined.StarOutline,
                        if (t.flagged) "Unflag" else "Flag",
                        Modifier.size(20.dp),
                        tint = if (t.flagged) Color(0xFFF59E0B) else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            Text(
                m.snippet, maxLines = 2, overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            val tags = t.labelIds.mapNotNull { vm.label(it) }
            if (tags.isNotEmpty() || t.isFollowUp) {
                Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (t.isFollowUp) com.auramail.app.ui.common.LabelChip("Follow-up", "violet")
                    tags.take(3).forEach { com.auramail.app.ui.common.LabelChip(it.name, it.color) }
                }
            }
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f), modifier = Modifier.padding(start = 68.dp))
}

@Composable
private fun MailDrawer(vm: MainViewModel, go: (() -> Unit) -> Unit) {
    val expanded = remember { mutableStateMapOf<String, Boolean>() }
    val inboxUnread = vm.folders.filter { it.specialUse == "inbox" }.sumOf { it.unreadCount }
    val itemColors = NavigationDrawerItemDefaults.colors(
        selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
        selectedTextColor = MaterialTheme.colorScheme.onPrimaryContainer,
        unselectedTextColor = MaterialTheme.colorScheme.onSurface,
        unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
    )

    ModalDrawerSheet(drawerContainerColor = MaterialTheme.colorScheme.surface) {
        LazyColumn(contentPadding = PaddingValues(12.dp)) {
            item {
                Row(Modifier.padding(horizontal = 12.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    vm.user?.let { Avatar(com.auramail.app.data.Address(it.name, it.email), 44.dp) }
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(vm.user?.name ?: "", style = MaterialTheme.typography.titleMedium)
                        Text(vm.user?.email ?: "", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                HorizontalDivider(Modifier.padding(vertical = 6.dp))
            }
            items(MainViewModel.UNIFIED, key = { "u-${it.first}" }) { (box, title) ->
                val badge = when (box) {
                    "inbox" -> inboxUnread
                    "drafts" -> 0
                    else -> 0
                }
                NavigationDrawerItem(
                    label = { Text(title) },
                    icon = { Icon(mailboxIcon(box), null) },
                    badge = { if (badge > 0) Text("$badge", fontWeight = FontWeight.SemiBold) },
                    selected = vm.mailbox == Mailbox.Unified(box),
                    onClick = { go { vm.open(Mailbox.Unified(box)) } },
                    colors = itemColors,
                )
            }
            if (vm.labels.isNotEmpty()) {
                item { SectionTitle("Labels") }
                items(vm.labels, key = { "l-${it.id}" }) { l ->
                    NavigationDrawerItem(
                        label = { Text(l.name) },
                        icon = { Icon(Icons.AutoMirrored.Outlined.Label, null, tint = accent(l.color)) },
                        badge = { if (l.unreadCount > 0) Text("${l.unreadCount}") },
                        selected = vm.mailbox == Mailbox.LabelBox(l.id),
                        onClick = { go { vm.open(Mailbox.LabelBox(l.id)) } },
                        colors = itemColors,
                    )
                }
            }
            item { SectionTitle("Accounts") }
            vm.accounts.forEach { acct ->
                val open = expanded[acct.id] ?: (vm.accounts.size == 1)
                item(key = "a-${acct.id}") {
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).clickable { expanded[acct.id] = !open }.padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(10.dp).clip(CircleShape).background(parseHex(acct.color)))
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) {
                            Text(acct.displayName.ifBlank { acct.email }, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (acct.displayName.isNotBlank()) Text(acct.email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, if (open) "Collapse" else "Expand")
                    }
                }
                if (open) {
                    items(vm.folders.filter { it.accountId == acct.id }, key = { "f-${it.id}" }) { f ->
                        FolderItem(f, vm.mailbox == Mailbox.FolderBox(f.id), itemColors) { go { vm.open(Mailbox.FolderBox(f.id)) } }
                    }
                }
            }
            item {
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                NavigationDrawerItem(label = { Text("Settings") }, icon = { Icon(Icons.Outlined.Settings, null) }, selected = false, onClick = { go { vm.navigate(Route.Settings) } }, colors = itemColors)
                NavigationDrawerItem(label = { Text("Sign out") }, icon = { Icon(Icons.Outlined.Logout, null) }, selected = false, onClick = { go { vm.logout() } }, colors = itemColors)
            }
        }
    }
}

@Composable
private fun FolderItem(f: Folder, selected: Boolean, colors: androidx.compose.material3.NavigationDrawerItemColors, onClick: () -> Unit) {
    NavigationDrawerItem(
        label = { Text(f.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        icon = { Icon(f.specialUse?.let { mailboxIcon(if (it == "all") "all" else it) } ?: Icons.Outlined.Folder, null) },
        badge = { if (f.unreadCount > 0) Text("${f.unreadCount}") },
        selected = selected,
        onClick = { if (f.selectable) onClick() },
        colors = colors,
        modifier = Modifier.padding(start = (12 * f.depth + 8).dp).height(48.dp),
    )
}

@Composable
private fun SectionTitle(text: String) {
    Text(
        text.uppercase(),
        Modifier.padding(start = 16.dp, top = 18.dp, bottom = 6.dp),
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}
