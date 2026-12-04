package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Draw
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Drafts
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.FilterAlt
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PhonelinkLock
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.Storage
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.BuildConfig
import com.auramail.app.data.Address
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.Avatar
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.GlassTopBar
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.NavIcon
import com.auramail.app.ui.design.NavRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.glass
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.shell.LocalOpenDrawer
import com.auramail.app.ui.theme.Aura

/* ───────────── Section catalogue (mirrors client/src/features/settings/meta.ts) ───────────── */

data class SectionMeta(
    val id: SettingsId,
    val label: String,
    val description: String,
    val icon: ImageVector,
    val tint: Pair<Color, Color>,
    val group: String,
    val keywords: String,
    val adminOnly: Boolean = false,
)

private fun tint(a: Long, b: Long) = Color(0xFF000000 or a) to Color(0xFF000000 or b)

val SECTIONS = listOf(
    SectionMeta(SettingsId.Profile, "Profile & password", "Your name, sign-in email and password.", Icons.Outlined.Person, tint(0x9ca3af, 0x6b7280), "Account", "name email password change role login security account me"),
    SectionMeta(SettingsId.Accounts, "Linked accounts", "Connect IMAP/SMTP mailboxes, check their connection and manage their folders.", Icons.Outlined.Email, tint(0x4aa3ff, 0x0a6cff), "Mail", "imap smtp gmail outlook yahoo icloud add account mailbox folders sync server host port password app password test connection"),
    SectionMeta(SettingsId.Signatures, "Signatures", "Create multiple signatures per account — paste raw HTML and preview it live.", Icons.Outlined.Draw, tint(0xffb340, 0xff8a00), "Mail", "signature html sign off footer default reply"),
    SectionMeta(SettingsId.Filters, "Automated filters", "Rules that sort new mail automatically while it syncs — e.g. “if the sender is X, move it to folder Y”.", Icons.Outlined.FilterAlt, tint(0x8583ff, 0x5856d6), "Mail", "rules filter move folder sender automatic sort label category"),
    SectionMeta(SettingsId.Labels, "Labels", "Create, rename, recolour and reorder labels that work across all accounts.", Icons.AutoMirrored.Outlined.Label, tint(0x34d399, 0x059669), "Mail", "labels tags colour color rename reorder"),
    SectionMeta(SettingsId.Favorites, "Sidebar favorites", "Choose and order the mailboxes, folders and labels pinned at the top of the menu.", Icons.Outlined.Star, tint(0xfcd34d, 0xf59e0b), "Mail", "favorites pinned sidebar menu order"),
    SectionMeta(SettingsId.Reading, "Reading", "How messages behave when you open and read them.", Icons.Outlined.Drafts, tint(0x4fd1e5, 0x0fa3b8), "Mail", "mark as read open unread conversation thread remote images privacy follow-up body paper"),
    SectionMeta(SettingsId.Sending, "Sending", "Undo send, default account and reply behaviour.", Icons.AutoMirrored.Outlined.Send, tint(0x5ad97a, 0x27a148), "Mail", "undo send delay reply all default account from encrypt compose"),
    SectionMeta(SettingsId.Sync, "Sync", "How much mail new accounts download and how often AuraMail checks for new mail.", Icons.Outlined.Sync, tint(0x60a5fa, 0x2563eb), "Mail", "sync poll interval days download history"),
    SectionMeta(SettingsId.AutoReplies, "Automatic replies", "Out of office: answer new mail automatically, optionally only between two dates.", Icons.Outlined.EventBusy, tint(0x5ac8fa, 0x0a84ff), "Mail", "out of office automatic reply vacation holiday away autoreply"),
    SectionMeta(SettingsId.Templates, "Templates", "Text you send often, ready to insert from the composer.", Icons.Outlined.Description, tint(0xa3e635, 0x65a30d), "Mail", "templates canned responses quick text reuse"),
    SectionMeta(SettingsId.QuickSteps, "Quick steps", "One-tap bundles of actions, like “mark as read and move to Done”.", Icons.Outlined.Bolt, tint(0xfcd34d, 0xf59e0b), "Mail", "quick steps actions automate one click macro"),
    SectionMeta(SettingsId.ContactGroups, "Contact groups", "Named lists of people you can add to To, Cc or Bcc in one go.", Icons.Outlined.Groups, tint(0x34d399, 0x059669), "Mail", "contact groups distribution list team people recipients"),
    SectionMeta(SettingsId.Blocked, "Blocked senders", "Addresses and domains whose mail goes straight to Junk, and where phishing reports go.", Icons.Outlined.Block, tint(0xff8595, 0xe11d48), "Mail", "block blocked senders junk domain phishing report"),
    SectionMeta(SettingsId.Appearance, "Theme & colors", "Make AuraMail yours — brand, light or dark, accent color, glass and text size.", Icons.Outlined.Palette, tint(0xff7ab8, 0xb04fe0), "Personalize", "brand halo obsidian fold classic theme dark light mode color accent backdrop glass density compact font size motion appearance"),
    SectionMeta(SettingsId.Notifications, "Notifications", "Choose when and how AuraMail lets you know about new mail.", Icons.Outlined.Notifications, tint(0xff6b6b, 0xff3b30), "Personalize", "notifications push sound alert preview calendar"),
    SectionMeta(SettingsId.Ai, "Private AI", "Local-only AI for drafting, suggestions and summaries. Your mail never leaves your machines.", Icons.Outlined.AutoAwesome, tint(0xb794ff, 0x7c3aed), "Intelligence", "ai ollama llm model local private assistant writing suggestions tone cache lm studio openai"),
    SectionMeta(SettingsId.Spam, "Spam protection", "Keep junk out of your inbox with an on-device classifier.", Icons.Outlined.Shield, tint(0xffc53d, 0xff9500), "Intelligence", "spam junk phishing filter sensitivity"),
    SectionMeta(SettingsId.Integrations, "Calendar & cloud", "Connect Google, Microsoft and Dropbox for calendar events and cloud attachments.", Icons.Outlined.EventAvailable, tint(0x5ac8fa, 0x0a84ff), "Connections", "google calendar drive microsoft outlook onedrive dropbox oauth integrations cloud storage"),
    SectionMeta(SettingsId.Privacy, "Privacy & devices", "App lock, screenshots, and the phones and browsers signed in to your account.", Icons.Outlined.PhonelinkLock, tint(0x34c759, 0x248a3d), "Security", "devices sessions sign out lock biometric fingerprint face screenshots privacy"),
    SectionMeta(SettingsId.Security, "Encryption", "End-to-end encryption with OpenPGP, on top of AES-256 encryption at rest.", Icons.Outlined.Lock, tint(0x8e8e93, 0x48484a), "Security", "pgp openpgp gpg encryption keys public private e2e end-to-end sign security fingerprint"),
    SectionMeta(SettingsId.Users, "Users", "Create sign-in details for other people. Every user gets fully separate, encrypted data.", Icons.Outlined.Group, tint(0x6aa5ff, 0x3a6fd8), "Administration", "users admin create login people team role disable reset password", adminOnly = true),
    SectionMeta(SettingsId.Data, "Data management", "Flush stored data so you can start fresh with your own configuration.", Icons.Outlined.Storage, tint(0xff8595, 0xe11d48), "Administration", "flush delete reset clear data cache wipe start over"),
)

fun sectionMeta(id: SettingsId) = SECTIONS.first { it.id == id }

/* ───────────── Page scaffold for every section ───────────── */

@Composable
fun SettingsPage(
    vm: MainViewModel,
    id: SettingsId,
    title: String = sectionMeta(id).label,
    description: String? = sectionMeta(id).description,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize().imePadding()) {
        GlassTopBar(title, onNav = { vm.back() }, actions = actions)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 28.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (description != null) Text(description, Modifier.padding(horizontal = 6.dp, vertical = 2.dp), style = MaterialTheme.typography.bodyMedium, color = Aura.colors.text2)
            content()
        }
    }
}

/** Routes a Settings section id to its screen (one file per section). */
@Composable
fun SettingsSectionScreen(vm: MainViewModel, id: SettingsId) {
    when (id) {
        SettingsId.Profile -> ProfileSection(vm)
        SettingsId.Accounts -> AccountsSection(vm)
        SettingsId.Signatures -> SignaturesSection(vm)
        SettingsId.Filters -> FiltersSection(vm)
        SettingsId.Labels -> LabelsSection(vm)
        SettingsId.Favorites -> FavoritesSection(vm)
        SettingsId.Reading -> ReadingSection(vm)
        SettingsId.Sending -> SendingSection(vm)
        SettingsId.Sync -> SyncSection(vm)
        SettingsId.AutoReplies -> AutoRepliesSection(vm)
        SettingsId.Templates -> TemplatesSection(vm)
        SettingsId.Blocked -> BlockedSendersSection(vm)
        SettingsId.QuickSteps -> QuickStepsSection(vm)
        SettingsId.ContactGroups -> ContactGroupsSection(vm)
        SettingsId.Appearance -> AppearanceSection(vm)
        SettingsId.Notifications -> NotificationsSection(vm)
        SettingsId.Ai -> AiSection(vm)
        SettingsId.Spam -> SpamSection(vm)
        SettingsId.Integrations -> IntegrationsSection(vm)
        SettingsId.Privacy -> PrivacySection(vm)
        SettingsId.Security -> SecuritySection(vm)
        SettingsId.Users -> UsersSection(vm)
        SettingsId.Data -> DataSection(vm)
    }
}

/* ───────────── Settings home ───────────── */

private fun matches(s: SectionMeta, q: String): Boolean {
    if (q.isBlank()) return true
    val hay = "${s.label} ${s.description} ${s.keywords} ${s.group}".lowercase()
    return q.lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }.all { hay.contains(it) }
}

@Composable
fun SettingsScreen(vm: MainViewModel) {
    val c = Aura.colors
    var query by rememberSaveable { mutableStateOf("") }
    val visible = SECTIONS.filter { (!it.adminOnly || vm.isAdmin) && matches(it, query) }
    val groups = visible.filter { query.isNotBlank() || it.id != SettingsId.Profile }.groupBy { it.group }

    Column(Modifier.fillMaxSize().imePadding()) {
        GlassTopBar("Settings", nav = NavIcon.Menu, onNav = LocalOpenDrawer.current)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 14.dp).padding(bottom = 28.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            AuraTextField(query, { query = it }, placeholder = "Search settings", leading = Icons.Outlined.Search)
            val u = vm.user
            if (query.isBlank() && u != null) {
                Row(
                    Modifier.fillMaxWidth().glass(corner = 22.dp).pressable(label = "Profile", scaleDown = false) { vm.navigate(Route.Section(SettingsId.Profile)) }.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Avatar(Address(u.name, u.email), 54.dp)
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(u.name, style = MaterialTheme.typography.titleMedium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(u.email, style = MaterialTheme.typography.bodyMedium, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Spacer(Modifier.height(4.dp))
                        AuraBadge(if (u.isAdmin) "Administrator" else "User", if (u.isAdmin) Tone.Accent else Tone.Neutral)
                    }
                    Text("Profile & password", style = MaterialTheme.typography.labelMedium, color = c.accentText)
                }
            }
            groups.forEach { (group, items) ->
                GlassGroup(if (group == "Administration" && !vm.isAdmin) "Your data" else group) {
                    items.forEachIndexed { i, s ->
                        if (i > 0) Hairline(start = 56.dp)
                        NavRow(s.label, { vm.navigate(Route.Section(s.id)) }, subtitle = s.description, tile = s.icon to s.tint)
                    }
                }
            }
            if (visible.isEmpty()) {
                EmptyState(Icons.Outlined.SearchOff, "No settings match “${query.trim()}”", message = "Try words like “password”, “dark”, “IMAP” or “signature”.")
            }
            Spacer(Modifier.height(4.dp))
            AuraButton("Sign out", { vm.logout() }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.AutoMirrored.Outlined.Logout)
            Text(
                "AuraMail for Android ${BuildConfig.VERSION_NAME} · ${vm.api.serverUrl.substringAfter("://")}\nMail is loaded live from your server and never saved on this phone.",
                Modifier.fillMaxWidth(),
                style = MaterialTheme.typography.bodySmall,
                color = c.text2,
                textAlign = TextAlign.Center,
            )
        }
    }
}
