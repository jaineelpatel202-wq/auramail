package com.auramail.app.ui.shell

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AllInbox
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Contacts
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Drafts
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Insights
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.MonitorHeart
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Outbox
import androidx.compose.material.icons.outlined.Report
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.TaskAlt
import kotlinx.serialization.json.put
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.R
import com.auramail.app.data.Address
import com.auramail.app.data.Folder
import com.auramail.app.ui.AppArea
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Mailbox
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.attachments.AttachmentScreen
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.compose.ComposeScreen
import com.auramail.app.ui.dashboard.DashboardScreen
import com.auramail.app.ui.design.IconTile
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.isTopLevel
import com.auramail.app.ui.mail.MailboxScreen
import com.auramail.app.ui.mail.ThreadScreen
import com.auramail.app.ui.search.SearchScreen
import com.auramail.app.ui.settings.AccountDetailScreen
import com.auramail.app.ui.settings.AccountWizardScreen
import com.auramail.app.ui.settings.FilterEditorScreen
import com.auramail.app.ui.settings.IntegrationConnectScreen
import com.auramail.app.ui.settings.SettingsScreen
import com.auramail.app.ui.settings.SettingsSectionScreen
import com.auramail.app.ui.settings.SignatureEditorScreen
import com.auramail.app.ui.theme.Aura
import com.auramail.app.ui.theme.accent
import com.auramail.app.ui.theme.parseHex
import kotlinx.coroutines.launch

/** Opens the navigation drawer from any top-level screen. */
val LocalOpenDrawer = staticCompositionLocalOf<() -> Unit> { {} }

fun areaTile(area: AppArea): Pair<ImageVector, Pair<Color, Color>> = when (area) {
    AppArea.Mail -> Icons.Outlined.Email to (Color(0xFF4AA3FF) to Color(0xFF0A6CFF))
    AppArea.Ask -> Icons.Outlined.AutoAwesome to (Color(0xFFB794FF) to Color(0xFF7C3AED))
    AppArea.Dashboard -> Icons.Outlined.Insights to (Color(0xFF5AD97A) to Color(0xFF27A148))
    AppArea.Calendar -> Icons.Outlined.CalendarMonth to (Color(0xFFFF8FA3) to Color(0xFFE0245E))
    AppArea.Tasks -> Icons.Outlined.TaskAlt to (Color(0xFF60A5FA) to Color(0xFF2563EB))
    AppArea.Contacts -> Icons.Outlined.Contacts to (Color(0xFFFFB340) to Color(0xFFFF8A00))
    AppArea.Notifications -> Icons.Outlined.Notifications to (Color(0xFFFF6B6B) to Color(0xFFFF3B30))
    AppArea.Status -> Icons.Outlined.MonitorHeart to (Color(0xFF4FD1E5) to Color(0xFF0FA3B8))
    AppArea.Settings -> Icons.Outlined.Settings to (Color(0xFF9CA3AF) to Color(0xFF6B7280))
}

fun areaRoute(area: AppArea): Route = when (area) {
    AppArea.Mail -> Route.Mail
    AppArea.Dashboard -> Route.Dashboard
    AppArea.Settings -> Route.Settings
    else -> Route.Area(area)
}

fun mailboxIcon(box: String): ImageVector = when (box) {
    "inbox" -> Icons.Outlined.Inbox
    "unread" -> Icons.Outlined.MarkEmailUnread
    "flagged" -> Icons.Outlined.StarOutline
    "sent" -> Icons.AutoMirrored.Outlined.Send
    "drafts" -> Icons.Outlined.Drafts
    "archive" -> Icons.Outlined.Archive
    "junk" -> Icons.Outlined.Report
    "trash" -> Icons.Outlined.Delete
    "snoozed" -> Icons.Outlined.Schedule
    else -> Icons.Outlined.AllInbox
}

/** Signed-in app: drawer + animated route stack. */
@Composable
fun AppShell(vm: MainViewModel) {
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val open: () -> Unit = { scope.launch { drawer.open() } }
    val current = vm.current

    // Ask for the notification permission once, the first time the signed-in app appears (Android 13+).
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val permission = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        if (android.os.Build.VERSION.SDK_INT >= 33 && !vm.askedNotificationPermission && vm.settings.notifications.enabled &&
            androidx.core.content.ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            vm.askedNotificationPermission = true
            kotlinx.coroutines.delay(1_500)
            runCatching { permission.launch(android.Manifest.permission.POST_NOTIFICATIONS) }
        }
        // Once: let AuraMail run unrestricted so background new-mail alerts aren't delayed by battery saving.
        val device = (ctx.applicationContext as com.auramail.app.AuraMailApp).device
        if (device.backgroundListening && !device.askedBatteryExemption && !com.auramail.app.push.MailListenerService.unrestricted(ctx)) {
            device.askedBatteryExemption = true
            kotlinx.coroutines.delay(6_000)
            com.auramail.app.push.MailListenerService.askUnrestricted(ctx)
        }
    }

    // Once, after the first sign-in on this phone: offer fingerprint / face unlock, so reopening AuraMail needs no
    // password or two-step code (the session stays in encrypted storage; the lock guards it).
    val lockAuth = com.auramail.app.ui.login.LocalAppLock.current
    val biometricPrefs = remember { (ctx.applicationContext as com.auramail.app.AuraMailApp).device }
    var offerBiometric by remember { androidx.compose.runtime.mutableStateOf(false) }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        if (!biometricPrefs.askedBiometric && !vm.appLock && lockAuth?.available() == true) {
            kotlinx.coroutines.delay(2_500)
            offerBiometric = true
        }
    }
    if (offerBiometric) {
        com.auramail.app.ui.design.ConfirmDialog(
            "Unlock with fingerprint or face?",
            "Open AuraMail with your fingerprint, face or screen lock instead of signing in again. You stay signed in, and AuraMail locks when you leave it. Change this any time in Settings → Privacy & devices.",
            "Turn on",
            onConfirm = {
                offerBiometric = false
                biometricPrefs.askedBiometric = true
                lockAuth?.authenticate("Turn on biometric unlock") { ok, _ -> if (ok) vm.updateAppLock(true) }
            },
            onDismiss = { offerBiometric = false; biometricPrefs.askedBiometric = true },
            dismissLabel = "Not now",
        )
    }

    CompositionLocalProvider(LocalOpenDrawer provides open) {
        ModalNavigationDrawer(
            drawerState = drawer,
            gesturesEnabled = current.isTopLevel || drawer.isOpen,
            scrimColor = Color.Black.copy(alpha = if (Aura.colors.dark) 0.5f else 0.28f),
            drawerContent = {
                AppDrawer(vm) { action ->
                    scope.launch { drawer.close() }
                    action()
                }
            },
        ) {
            BackHandler(enabled = drawer.isOpen) { scope.launch { drawer.close() } }
            BackHandler(enabled = !drawer.isOpen && vm.backStack.size > 1) { vm.back() }
            val depth = vm.backStack.size
            val reduce = Aura.reduceMotion
            AnimatedContent(
                targetState = current to depth,
                transitionSpec = {
                    val forward = targetState.second >= initialState.second
                    if (reduce) fadeIn(tween(120)) togetherWith fadeOut(tween(120))
                    else if (forward) (slideInHorizontally(tween(280)) { it / 5 } + fadeIn(tween(220))) togetherWith fadeOut(tween(160))
                    else fadeIn(tween(200)) togetherWith (slideOutHorizontally(tween(260)) { it / 5 } + fadeOut(tween(200)))
                },
                label = "nav",
            ) { (route, _) ->
                Screen(vm, route)
            }
        }
    }
}

@Composable
private fun Screen(vm: MainViewModel, route: Route) {
    when (route) {
        Route.Mail -> MailboxScreen(vm)
        is Route.Thread -> ThreadScreen(vm, route)
        is Route.Compose -> ComposeScreen(vm, route.draft)
        is Route.NewMeeting -> com.auramail.app.ui.meetings.MeetingScreen(vm, route.attendees)
        is Route.Search -> SearchScreen(vm, route.query)
        Route.Dashboard -> DashboardScreen(vm)
        Route.Outbox -> com.auramail.app.ui.mail.OutboxScreen(vm)
        is Route.DivertLog -> com.auramail.app.ui.settings.DivertLogScreen(vm, route.filterId, route.filterName)
        is Route.Attachment -> AttachmentScreen(vm, route)
        is Route.Area -> when (route.area) {
            AppArea.Calendar -> com.auramail.app.ui.calendar.CalendarScreen(vm)
            AppArea.Tasks -> com.auramail.app.ui.organize.TasksScreen(vm)
            AppArea.Ask -> com.auramail.app.ui.ask.AskScreen(vm)
            AppArea.Contacts -> com.auramail.app.ui.contacts.ContactsScreen(vm)
            AppArea.Notifications -> com.auramail.app.ui.notifications.NotificationsScreen(vm)
            AppArea.Status -> com.auramail.app.ui.status.StatusScreen(vm)
            // Mail, Dashboard and Settings have their own routes (areaRoute) and never arrive here.
            else -> com.auramail.app.ui.mail.MailboxScreen(vm)
        }
        Route.Settings -> SettingsScreen(vm)
        is Route.Section -> SettingsSectionScreen(vm, route.id)
        is Route.AccountDetail -> AccountDetailScreen(vm, route.accountId)
        Route.AccountWizard -> AccountWizardScreen(vm)
        is Route.FilterEditor -> FilterEditorScreen(vm, route.filter, route.seedAccountId)
        is Route.SignatureEditor -> SignatureEditorScreen(vm, route.signature, route.accountId)
        is Route.IntegrationConnect -> IntegrationConnectScreen(vm, route.provider)
    }
}

/* ───────────── Drawer ───────────── */

private data class DrawerEntry(val key: String, val title: String, val icon: ImageVector, val iconTint: Color?, val count: Int, val strong: Boolean, val selected: Boolean, val onClick: () -> Unit)

@Composable
fun AppDrawer(vm: MainViewModel, go: (() -> Unit) -> Unit) {
    val c = Aura.colors
    val expanded = remember { mutableStateMapOf<String, Boolean>() }
    val inMail = vm.backStack.none { it is Route.Area || it == Route.Settings || it == Route.Dashboard }

    fun sum(special: String, unread: Boolean) = vm.folders.filter { it.specialUse == special }.sumOf { if (unread) it.unreadCount else it.totalCount }
    fun mailboxEntry(box: String): DrawerEntry {
        val title = if (box == "inbox") "All inboxes" else MainViewModel.UNIFIED.firstOrNull { it.first == box }?.second ?: box
        val (count, strong) = when (box) {
            "inbox" -> sum("inbox", true) to true
            "drafts" -> sum("drafts", false) to false
            "junk" -> sum("junk", true) to false
            else -> 0 to false
        }
        return DrawerEntry("m:$box", title, mailboxIcon(box), null, count, strong, inMail && vm.mailbox == Mailbox.Unified(box)) {
            go { vm.open(Mailbox.Unified(box)) }
        }
    }

    val favorites = vm.favorites.mapNotNull { f ->
        when (f.kind) {
            "mailbox" -> f.mailbox?.let { mailboxEntry(it) }
            "folder" -> vm.folder(f.folderId)?.let { folder ->
                DrawerEntry(f.key, folder.name, folderIcon(folder), null, folderCount(folder), false, inMail && vm.mailbox == Mailbox.FolderBox(folder.id)) {
                    go { vm.open(Mailbox.FolderBox(folder.id)) }
                }
            }
            else -> vm.label(f.labelId)?.let { l ->
                DrawerEntry(f.key, l.name, Icons.AutoMirrored.Outlined.Label, accent(l.color), l.unreadCount, false, inMail && vm.mailbox == Mailbox.LabelBox(l.id)) {
                    go { vm.open(Mailbox.LabelBox(l.id)) }
                }
            }
        }
    }
    val favoriteBoxes = vm.favorites.filter { it.kind == "mailbox" }.mapNotNull { it.mailbox }.toSet()
    val otherBoxes = MainViewModel.UNIFIED.map { it.first }.filter { it !in favoriteBoxes }

    ModalDrawerSheet(
        drawerContainerColor = if (com.auramail.app.ui.theme.Aura.brand == "classic") (if (c.dark) Color(0xF2181A21) else Color(0xF5F8F9FC)) else c.bg.copy(alpha = 0.97f),
        drawerContentColor = c.text,
        drawerShape = RoundedCornerShape(topEnd = 28.dp, bottomEnd = 28.dp),
        modifier = Modifier.width(318.dp),
    ) {
        LazyColumn(Modifier.fillMaxHeight().background(com.auramail.app.ui.design.glassSheen(c)), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 24.dp)) {
            item {
                Column(Modifier.statusBarsPadding().padding(start = 6.dp, end = 6.dp, top = 14.dp, bottom = 10.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        com.auramail.app.ui.design.BrandMark(40.dp)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text("AuraMail", style = MaterialTheme.typography.titleLarge, color = c.text)
                            Text(vm.api.serverUrl.substringAfter("://"), style = MaterialTheme.typography.labelMedium, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    vm.user?.let { u ->
                        Row(
                            Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(c.fill)
                                .pressable(label = "Profile", scaleDown = false) { go { vm.openArea(Route.Settings); vm.navigate(Route.Section(SettingsId.Profile)) } }
                                .padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Avatar(Address(u.name, u.email), 38.dp)
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(u.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(u.email, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
            items(AppArea.entries.toList(), key = { "area-${it.name}" }) { area ->
                val route = areaRoute(area)
                val selected = when (area) {
                    AppArea.Mail -> inMail
                    AppArea.Settings -> vm.backStack.any { it == Route.Settings }
                    else -> vm.backStack.any { it == route }
                }
                AreaRow(area, selected, badge = if (area == AppArea.Notifications) vm.unreadNotifications else 0) { go { vm.openArea(route) } }
            }
            val folded = vm.settings.sidebar.favoritesCollapsed
            item {
                // Tap "Favorites" to fold the list away to this one line (saved, so the web app folds too).
                Row(Modifier.fillMaxWidth().padding(top = 16.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(
                        Modifier.weight(1f).clip(RoundedCornerShape(10.dp))
                            .pressable(label = if (folded) "Show favorites" else "Hide favorites", scaleDown = false) {
                                vm.patch("sidebar") { put("favoritesCollapsed", !folded) }
                            }.padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Favorites", style = MaterialTheme.typography.labelLarge, color = c.text2)
                        Icon(if (folded) Icons.Outlined.ExpandMore else Icons.Outlined.ExpandLess, null, Modifier.padding(start = 4.dp).size(18.dp), tint = c.text2)
                    }
                    PlainIconButton(Icons.Outlined.Edit, "Edit favorites", { go { vm.openArea(Route.Settings); vm.navigate(Route.Section(SettingsId.Favorites)) } }, size = 34.dp, iconSize = 18.dp, tint = c.text2)
                }
            }
            if (!folded) {
                if (favorites.isEmpty()) item { DrawerHint("Pin mailboxes, folders and labels in Settings → Favorites.") }
                items(favorites, key = { "fav-${it.key}" }) { DrawerItem(it) }
            }
            item { DrawerHeader("Labels", "New label", Icons.Outlined.Add) { go { vm.openArea(Route.Settings); vm.navigate(Route.Section(SettingsId.Labels)) } } }
            if (vm.labels.isEmpty()) item { DrawerHint("Tag emails across all your accounts.") }
            items(vm.labels, key = { "label-${it.id}" }) { l ->
                DrawerItem(DrawerEntry(l.id, l.name, Icons.AutoMirrored.Outlined.Label, accent(l.color), l.unreadCount, false, inMail && vm.mailbox == Mailbox.LabelBox(l.id)) { go { vm.open(Mailbox.LabelBox(l.id)) } })
            }
            item { DrawerHeader("Accounts", "Manage accounts", Icons.Outlined.Settings) { go { vm.openArea(Route.Settings); vm.navigate(Route.Section(SettingsId.Accounts)) } } }
            vm.accounts.forEach { acct ->
                val open = expanded[acct.id] ?: (vm.accounts.size == 1)
                item(key = "acct-${acct.id}") {
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).pressable(label = acct.title, scaleDown = false) { expanded[acct.id] = !open }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(10.dp).clip(CircleShape).background(parseHex(acct.color)))
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(acct.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (acct.displayName.isNotBlank()) Text(acct.email, style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, if (open) "Collapse" else "Expand", tint = c.text2)
                    }
                }
                if (open) {
                    items(vm.folders.filter { it.accountId == acct.id }, key = { "folder-${it.id}" }) { f ->
                        DrawerItem(
                            DrawerEntry(f.id, f.name, folderIcon(f), null, folderCount(f), f.specialUse == "inbox", inMail && vm.mailbox == Mailbox.FolderBox(f.id)) {
                                if (f.selectable) go { vm.open(Mailbox.FolderBox(f.id)) }
                            },
                            indent = 14 * f.depth + 12,
                        )
                    }
                }
            }
            if (otherBoxes.isNotEmpty()) {
                item { DrawerHeader("More mailboxes", null) {} }
                items(otherBoxes, key = { "more-$it" }) { DrawerItem(mailboxEntry(it)) }
            }
            item {
                DrawerItem(DrawerEntry("outbox", "Outbox", Icons.Outlined.Outbox, null, 0, false, vm.current == Route.Outbox) { go { vm.navigate(Route.Outbox) } })
            }
            item {
                Spacer(Modifier.height(10.dp))
                DrawerItem(DrawerEntry("logout", "Sign out", Icons.AutoMirrored.Outlined.Logout, null, 0, false, false) { go { vm.logout() } })
            }
        }
    }
}

fun folderIcon(f: Folder): ImageVector = f.specialUse?.let { mailboxIcon(if (it == "all") "all" else it) } ?: Icons.Outlined.Folder

/** Unread (or draft) count shown next to a folder, like the web. */
fun folderCount(f: Folder): Int = when (f.specialUse) {
    "drafts" -> f.totalCount
    "sent", "trash", "all" -> 0
    else -> f.unreadCount
}

@Composable
private fun AreaRow(area: AppArea, selected: Boolean, badge: Int = 0, onClick: () -> Unit) {
    val c = Aura.colors
    val (icon, tint) = areaTile(area)
    Row(
        Modifier.fillMaxWidth().padding(vertical = 1.dp).clip(RoundedCornerShape(14.dp))
            .background(if (selected) c.accentSoft else Color.Transparent)
            .pressable(label = area.title, scaleDown = false, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconTile(icon, tint, size = 28.dp)
        Spacer(Modifier.width(12.dp))
        Text(
            area.title,
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            color = if (selected) c.accentText else c.text,
        )
        if (badge > 0) {
            Text(
                if (badge > 99) "99+" else "$badge",
                Modifier.clip(RoundedCornerShape(50)).background(c.accent).padding(horizontal = 7.dp, vertical = 1.dp),
                style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = c.onAccent,
            )
        }
    }
}

@Composable
private fun DrawerHeader(title: String, actionLabel: String?, actionIcon: ImageVector = Icons.Outlined.Edit, onAction: () -> Unit) {
    val c = Aura.colors
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, top = 16.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = c.text2)
        if (actionLabel != null) PlainIconButton(actionIcon, actionLabel, onAction, size = 34.dp, iconSize = 18.dp, tint = c.text2)
    }
}

@Composable
private fun DrawerHint(text: String) {
    Text(text, Modifier.padding(horizontal = 12.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = Aura.colors.text3)
}

@Composable
private fun DrawerItem(e: DrawerEntry, indent: Int = 0) {
    val c = Aura.colors
    Row(
        Modifier.fillMaxWidth().padding(start = indent.dp, top = 1.dp, bottom = 1.dp).clip(RoundedCornerShape(12.dp))
            .background(if (e.selected) c.accentSoft else Color.Transparent)
            .pressable(label = e.title, scaleDown = false, onClick = e.onClick)
            .padding(horizontal = 12.dp, vertical = if (Aura.compact) 8.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(e.icon, null, Modifier.size(20.dp), tint = e.iconTint ?: if (e.selected) c.accentText else c.text2)
        Text(
            e.title,
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = if (e.selected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (e.selected) c.accentText else c.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (e.count > 0) {
            Text(
                if (e.count > 999) "999+" else "${e.count}",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (e.strong) FontWeight.Bold else FontWeight.Medium,
                color = if (e.strong) c.accentText else c.text2,
            )
        }
    }
}
