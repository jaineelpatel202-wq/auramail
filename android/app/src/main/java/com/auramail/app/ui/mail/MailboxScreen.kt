package com.auramail.app.ui.mail

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.DeleteForever
import androidx.compose.material.icons.outlined.Drafts
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PriorityHigh
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.ui.draw.drawBehind
import com.auramail.app.ui.design.specularRim
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.material.icons.outlined.SelectAll
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.auramail.app.data.deleteDraft
import com.auramail.app.data.drafts
import com.auramail.app.ui.dashboard.CATEGORY_LABELS
import com.auramail.app.ui.design.AuraChip
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.SectionHeader
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.accent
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
import androidx.compose.material.icons.outlined.CalendarMonth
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
    val box = (vm.mailbox as? Mailbox.Unified)?.box ?: (vm.mailbox as? Mailbox.AccountBox)?.box ?: vm.folder((vm.mailbox as? Mailbox.FolderBox)?.folderId)?.specialUse
    val showCategories = box == null || box == "inbox" || box == "unread" || box == "all" || box == "archive" || box == "flagged"
    val isDrafts = box == "drafts"
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            if (vm.selecting) {
                GlassTopBar(
                    title = "${vm.selected.size} selected",
                    nav = NavIcon.Close,
                    onNav = { vm.clearSelection() },
                ) {
                    GlassIconButton(Icons.Outlined.SelectAll, "Select all", { vm.selectAll() })
                }
            } else {
                GlassTopBar(
                    title = vm.mailboxTitle(),
                    subtitle = listOfNotNull(sub, if (unread > 0) "$unread unread" else null).joinToString(" · "),
                    nav = NavIcon.Menu,
                    onNav = LocalOpenDrawer.current,
                ) {
                    GlassIconButton(Icons.Outlined.FilterList, if (vm.unreadOnly) "Show all" else "Show unread only", vm::toggleUnreadOnly, active = vm.unreadOnly)
                    GlassIconButton(Icons.Outlined.Search, "Search", { vm.navigate(Route.Search()) })
                }
            }
            if (vm.focusActive && !vm.selecting) FocusTabs(vm)
            if (showCategories && !vm.selecting) CategoryChips(vm)
            PullToRefreshBox(
                isRefreshing = vm.refreshing,
                onRefresh = { vm.refresh() },
                modifier = Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 6.dp),
            ) {
                Box(Modifier.fillMaxSize().glass(corner = 24.dp)) {
                    when {
                        vm.threads.isEmpty() && vm.listLoading -> LoadingState()
                        vm.threads.isEmpty() && vm.listError != null -> ErrorState(vm.listError!!) { vm.refresh() }
                        vm.threads.isEmpty() && !isDrafts -> EmptyList(vm)
                        else -> ThreadList(vm, isDrafts)
                    }
                }
            }
        }
        if (vm.selecting) {
            BulkBar(vm, box, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(12.dp))
        } else {
            Column(
                Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(20.dp),
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // "New meeting" sits next to Compose: both start something you send from a mailbox.
                GlassIconButton(Icons.Outlined.CalendarMonth, "New meeting", { vm.navigate(Route.NewMeeting()) }, size = 48.dp)
                ComposeFab { vm.navigate(Route.Compose(ComposeDraft())) }
            }
        }
    }
}

/** Outlook's Focused / Other tabs on the inbox (GET /messages?focus=). */
@Composable
private fun FocusTabs(vm: MainViewModel) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
        com.auramail.app.ui.design.SegmentedControl(listOf("focused" to "Focused", "other" to "Other"), vm.focusTab, { vm.setFocus(it) })
    }
}

/** All / Primary / Work / … (GET /messages?category=). */
@Composable
private fun CategoryChips(vm: MainViewModel) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        AuraChip("All", vm.category == null, { vm.setCategoryFilter(null) })
        CATEGORY_LABELS.forEach { (key, meta) ->
            AuraChip(meta.first, vm.category == key, { vm.setCategoryFilter(if (vm.category == key) null else key) }, dot = accent(meta.second))
        }
    }
}

/** Actions for the selected conversations. */
@Composable
private fun BulkBar(vm: MainViewModel, box: String?, modifier: Modifier) {
    val c = Aura.colors
    var sheet by remember { mutableStateOf<String?>(null) }
    val inTrashOrJunk = box == "trash" || box == "junk"
    val chosen = vm.threads.filter { it.threadId in vm.selected }
    val anyUnread = chosen.any { it.unreadCount > 0 }
    Row(
        modifier.fillMaxWidth().glass(corner = 22.dp, strong = true).padding(horizontal = 6.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlainIconButton(if (anyUnread) Icons.Outlined.MarkEmailRead else Icons.Outlined.MarkEmailUnread, if (anyUnread) "Mark as read" else "Mark as unread", { vm.bulk(if (anyUnread) "read" else "unread") }, tint = c.text)
        PlainIconButton(Icons.Outlined.Archive, "Archive", { vm.bulk("archive") }, tint = c.text)
        PlainIconButton(Icons.AutoMirrored.Outlined.DriveFileMove, "Move to…", { sheet = "move" }, tint = c.text)
        PlainIconButton(Icons.AutoMirrored.Outlined.Label, "Labels…", { sheet = "label" }, tint = c.text)
        if (inTrashOrJunk) PlainIconButton(Icons.Outlined.DeleteForever, "Delete forever", { sheet = "delete" }, tint = c.danger)
        else PlainIconButton(Icons.Outlined.Delete, "Move to Trash", { vm.bulk("trash") }, tint = c.danger)
        PlainIconButton(Icons.Outlined.MoreVert, "More actions", { sheet = "more" }, tint = c.text)
    }
    when (sheet) {
        "move" -> PickerSheet("Move ${vm.selected.size} to", folderOptions(vm, chosen.flatMap { it.accountIds.ifEmpty { listOf(it.latest.accountId) } }.toSet()), onDismiss = { sheet = null }) { id ->
            sheet = null; vm.bulk("move", folderId = id)
        }
        "label" -> PickerSheet("Add label", vm.labels.map { Triple(it.id, it.name, false) }, empty = "No labels yet — create them in Settings → Labels.", onDismiss = { sheet = null }) { id ->
            sheet = null; vm.bulk("label", labelId = id)
        }
        "category" -> PickerSheet("Set category", CATEGORY_LABELS.map { (k, v) -> Triple(k, v.first, false) }, onDismiss = { sheet = null }) { k ->
            sheet = null; vm.bulk("categorize", category = k)
        }
        "quick" -> PickerSheet("Quick steps", vm.settings.quickSteps.map { Triple(it.id, it.name, false) }, onDismiss = { sheet = null }) { id ->
            sheet = null
            val ids = vm.selected.toList()
            vm.clearSelection()
            vm.settings.quickSteps.firstOrNull { it.id == id }?.let { vm.runQuickStep(it, ids) }
        }
        "snooze" -> com.auramail.app.ui.organize.TimeSheet("Snooze until", com.auramail.app.ui.organize.snoozePresets(), onDismiss = { sheet = null }) { t ->
            vm.bulkState(snoozeUntil = t, message = "Snoozed until ${com.auramail.app.ui.organize.formatWhen(t)}")
        }
        "more" -> PickerSheet("More actions", listOfNotNull(
            Triple("pin", "Pin to top", false),
            Triple("unpin", "Unpin", false),
            Triple("snooze", "Snooze…", false),
            if (vm.settings.quickSteps.isNotEmpty()) Triple("quick", "Quick steps…", false) else null,
            Triple("flag", "Flag", false),
            Triple("unflag", "Remove flag", false),
            Triple("category", "Set category…", false),
            Triple("unlabel", "Remove a label…", false),
            if (box == "junk") Triple("not_spam", "Not junk", false) else Triple("spam", "Report junk", false),
        ), onDismiss = { sheet = null }) { k ->
            sheet = when (k) {
                "category" -> "category"
                "unlabel" -> "unlabel"
                "snooze" -> "snooze"
                "quick" -> "quick"
                "pin" -> { vm.bulkState(pinned = true, message = "Pinned to the top"); null }
                "unpin" -> { vm.bulkState(pinned = false, message = "Unpinned"); null }
                else -> { vm.bulk(k); null }
            }
        }
        "unlabel" -> PickerSheet("Remove label", vm.labels.map { Triple(it.id, it.name, false) }, onDismiss = { sheet = null }) { id ->
            sheet = null; vm.bulk("unlabel", labelId = id)
        }
        "delete" -> ConfirmDialog(
            "Delete ${vm.selected.size} conversation${if (vm.selected.size == 1) "" else "s"} forever?",
            "They’re removed from the mail server too. This can’t be undone.",
            "Delete forever", danger = true,
            onDismiss = { sheet = null },
            onConfirm = { sheet = null; vm.bulk("delete") },
        )
    }
}

/** Selectable folders of the given accounts (all accounts when empty), grouped by account. */
fun folderOptions(vm: MainViewModel, accountIds: Set<String>): List<Triple<String, String, Boolean>> {
    val accounts = vm.accounts.filter { accountIds.isEmpty() || it.id in accountIds }
    return accounts.flatMap { a ->
        vm.folders.filter { it.accountId == a.id && it.selectable }.map { f ->
            Triple(f.id, "  ".repeat(f.depth) + f.name + if (accounts.size > 1) " · ${a.email}" else "", false)
        }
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
            // Glossy upper half and a shaded base so the button reads as a raised glass pill.
            .background(Brush.verticalGradient(0f to Color.White.copy(alpha = 0.32f), 0.48f to Color.White.copy(alpha = 0.06f), 0.5f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.14f)))
            .drawBehind { specularRim(22.dp.toPx(), 0.9f) }
            .border(1.dp, Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.55f), Color.White.copy(alpha = 0.08f))), RoundedCornerShape(22.dp))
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
private fun ThreadList(vm: MainViewModel, isDrafts: Boolean) {
    val c = Aura.colors
    val state = rememberLazyListState()
    val nearEnd by remember { derivedStateOf { state.layoutInfo.visibleItemsInfo.lastOrNull()?.index?.let { it >= state.layoutInfo.totalItemsCount - 6 } ?: false } }
    LaunchedEffect(nearEnd, vm.threads.size) { if (nearEnd && vm.hasMore) vm.loadMore() }
    val inTrash = (vm.mailbox as? Mailbox.Unified)?.box == "trash" || vm.folder((vm.mailbox as? Mailbox.FolderBox)?.folderId)?.specialUse == "trash"

    // Drafts saved in AuraMail (autosaved while composing) sit above the mail-server Drafts folder.
    val saved = if (isDrafts) rememberLoaded(vm.threads.size) { vm.api.drafts() } else null
    LazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp, bottom = 110.dp)) {
        val local = saved?.data.orEmpty()
        if (local.isNotEmpty()) {
            item(key = "saved-header") { SectionHeader("Saved in AuraMail", Modifier.padding(horizontal = 10.dp)) }
            items(local, key = { "d-${it.id}" }) { d -> SavedDraftRow(vm, d) { saved?.reload() } }
            if (vm.threads.isNotEmpty()) item(key = "server-header") { SectionHeader("On your mail server", Modifier.padding(horizontal = 10.dp)) }
        }
        if (isDrafts && vm.threads.isEmpty() && local.isEmpty() && saved?.loading == false) {
            item { EmptyState(Icons.Outlined.Drafts, "No drafts", Modifier.padding(top = 60.dp), message = "Emails you start and don’t send are saved here automatically.") }
        }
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

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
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
    val isSelected = t.threadId in vm.selected
    val pad = if (Aura.compact) 9.dp else 13.dp
    val st = t.state ?: m.state
    val now = System.currentTimeMillis()
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                // Outlook-style selection: a solid accent tint with a bar on the leading edge. Unread rows get no
                // background at all; the dot, bold sender and accent subject carry it.
                .background(if (isSelected) c.accent.copy(alpha = if (c.dark) 0.26f else 0.16f).compositeOver(c.glassStrong.copy(alpha = 1f)) else Color.Transparent)
                .drawBehind { if (isSelected) drawRect(c.accent, size = androidx.compose.ui.geometry.Size(3.dp.toPx(), size.height)) }
                .combinedClickable(
                    onClickLabel = m.subject,
                    onLongClickLabel = "Select",
                    onLongClick = { vm.toggleSelect(t.threadId) },
                    onClick = { if (vm.selecting) vm.toggleSelect(t.threadId) else vm.navigate(Route.Thread(t.threadId, m.subject)) },
                )
                .padding(start = 12.dp, end = 8.dp, top = pad, bottom = pad),
            verticalAlignment = Alignment.Top,
        ) {
            Box(Modifier.width(10.dp).padding(top = 16.dp), contentAlignment = Alignment.Center) {
                if (unread) Box(Modifier.size(8.dp).clip(CircleShape).background(c.accent))
            }
            Spacer(Modifier.width(4.dp))
            Box {
                if (isSelected) {
                    Box(Modifier.size(if (Aura.compact) 38.dp else 42.dp).clip(CircleShape).background(c.accent), contentAlignment = Alignment.Center) {
                        Icon(Icons.Outlined.Check, "Selected", Modifier.size(22.dp), tint = c.onAccent)
                    }
                } else Avatar(if (m.isOutgoing) (m.to.firstOrNull() ?: m.from) else m.from, if (Aura.compact) 38.dp else 42.dp)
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
                    if (m.importance == "high") Icon(Icons.Outlined.PriorityHigh, "High importance", Modifier.padding(end = 2.dp).size(16.dp), tint = c.danger)
                    Text(
                        m.subject.ifBlank { "(no subject)" }, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (unread) c.accentText else c.text,
                    )
                    if (st?.pinned == true) Icon(Icons.Outlined.PushPin, "Pinned", Modifier.padding(start = 4.dp).size(16.dp), tint = c.accentText)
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
                val snoozedUntil = st?.snoozedUntil?.takeIf { it > now }
                val due = st?.dueAt
                if (tags.isNotEmpty() || followUp || snoozedUntil != null || due != null) {
                    Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (snoozedUntil != null) LabelChip("Snoozed · ${com.auramail.app.ui.organize.formatWhen(snoozedUntil)}", "amber")
                        if (due != null) LabelChip("Due ${com.auramail.app.ui.organize.formatWhen(due)}", if (due < now) "rose" else "orange")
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

@Composable
private fun SavedDraftRow(vm: MainViewModel, d: com.auramail.app.data.Draft, reload: () -> Unit) {
    val c = Aura.colors
    val r = d.request
    var confirm by remember { mutableStateOf(false) }
    Column {
        Row(
            Modifier.fillMaxWidth().pressable(label = r.subject, scaleDown = false) {
                vm.navigate(Route.Compose(ComposeDraft(
                    mode = r.mode, accountId = r.accountId ?: d.accountId, to = r.to, cc = r.cc, bcc = r.bcc, subject = r.subject,
                    relatedMessageId = r.relatedMessageId, rawHtml = r.html, draftId = d.id, carried = r.attachments,
                    encrypt = r.encrypt, sign = r.sign,
                )))
            }.padding(start = 16.dp, end = 6.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(38.dp).clip(CircleShape).background(c.accentSoft), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Edit, null, Modifier.size(19.dp), tint = c.accentText)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        if (r.to.isNotEmpty()) "To: " + r.to.joinToString { it.display } else "No recipients yet",
                        Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    Text(shortDate(d.updatedAt), style = MaterialTheme.typography.labelMedium, color = c.text2)
                }
                Text(r.subject.ifBlank { "(no subject)" }, style = MaterialTheme.typography.bodyMedium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(htmlSnippet(r.html).ifBlank { "Empty draft" }, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            PlainIconButton(Icons.Outlined.Delete, "Delete draft", { confirm = true }, tint = c.danger)
        }
        Hairline(start = 66.dp)
    }
    if (confirm) {
        ConfirmDialog("Delete this draft?", "It’s removed from AuraMail. This can’t be undone.", "Delete", danger = true, onDismiss = { confirm = false }, onConfirm = {
            confirm = false
            vm.launch("Couldn’t delete the draft") { vm.api.deleteDraft(d.id); reload() }
        })
    }
}

fun htmlSnippet(html: String): String = html.replace(Regex("(?is)<(style|script)[^>]*>.*?</\\1>"), " ").replace(Regex("<[^>]+>"), " ")
    .replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace(Regex("\\s+"), " ").trim()
