package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Contacts
import androidx.compose.material.icons.outlined.DeleteForever
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Warning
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.auramail.app.data.flush
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraTextField
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.theme.Aura

private data class Scope(val scope: String, val title: String, val description: String, val consequence: String, val icon: ImageVector, val danger: Boolean = false)

private val SCOPES = listOf(
    Scope("mail", "Mail cache", "Deletes downloaded messages, attachments and the search index. Your linked accounts stay, and mail re-syncs from the servers.",
        "All downloaded mail, attachments and the search index will be removed and re-downloaded from your mail servers. This can take a while for large mailboxes.", Icons.Outlined.MarkEmailRead),
    Scope("ai", "AI data", "Clears cached AI responses, learned writing style, reply suggestions and Ask AI conversations.",
        "Cached responses, your learned writing style and all Ask AI conversations will be deleted. Suggestions will start learning again from scratch.", Icons.Outlined.AutoAwesome),
    Scope("contacts", "Contacts", "Removes your contact book, including notes and favorites. Contacts are rebuilt automatically from new mail.",
        "Every contact, note and favorite will be deleted.", Icons.Outlined.Contacts),
    Scope("notifications", "Notifications", "Clears your notification history. Push settings stay as they are.",
        "Your notification history will be cleared.", Icons.Outlined.Notifications),
    Scope("everything", "Everything", "Start fresh: removes linked accounts and all of their mail, signatures, filters, contacts, AI data and notifications, and resets your preferences. Your sign-in, OpenPGP keys and connected integrations stay.",
        "Every linked account and all data that belongs to your user — mail, signatures, filters, contacts, AI data and notifications — will be permanently deleted, and your preferences reset from this server. Mail on your providers is not touched.", Icons.Outlined.DeleteForever, danger = true),
)

@Composable
fun DataSection(vm: MainViewModel) {
    var pending by remember { mutableStateOf<Scope?>(null) }
    SettingsPage(vm, SettingsId.Data) {
        Callout("These actions can’t be undone", "Flushing only affects your data on this AuraMail server. Messages stored at Gmail, Outlook or your other providers are never deleted.", icon = Icons.Outlined.Warning, tone = Tone.Warning)
        GlassGroup("Clear data") {
            SCOPES.filter { !it.danger }.forEachIndexed { i, s ->
                if (i > 0) Hairline()
                ScopeRow(s) { pending = s }
            }
        }
        GlassGroup("Danger zone") {
            SCOPES.filter { it.danger }.forEach { s -> ScopeRow(s) { pending = s } }
        }
    }
    pending?.let { s -> FlushDialog(vm, s) { pending = null } }
}

@Composable
private fun ScopeRow(s: Scope, onFlush: () -> Unit) {
    val c = Aura.colors
    Column(Modifier.fillMaxWidth().padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(s.icon, null, tint = if (s.danger) c.danger else c.text2)
            Spacer(Modifier.width(12.dp))
            Text(s.title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text)
            AuraButton(if (s.danger) "Flush everything…" else "Flush…", onFlush, kind = if (s.danger) ButtonKind.Danger else ButtonKind.Secondary, small = true)
        }
        Text(s.description, Modifier.padding(start = 36.dp, top = 4.dp), style = MaterialTheme.typography.bodyMedium, color = c.text2)
    }
}

@Composable
private fun FlushDialog(vm: MainViewModel, s: Scope, onClose: () -> Unit) {
    var typed by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    ConfirmDialog(
        title = "Flush ${s.title.lowercase()}?",
        message = s.consequence,
        confirmLabel = "Flush permanently",
        danger = true,
        busy = busy,
        confirmEnabled = typed.trim() == "FLUSH",
        onDismiss = onClose,
        onConfirm = {
            busy = true
            error = null
            vm.launch {
                try {
                    vm.api.flush(s.scope)
                    vm.toast(if (s.scope == "everything") "All your data was flushed. Add an account to start fresh." else "${s.title} flushed")
                    vm.loadChrome()
                    vm.refresh(silent = true)
                    onClose()
                } catch (e: Exception) {
                    error = e.message
                } finally {
                    busy = false
                }
            }
        },
        content = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                AuraTextField(typed, { typed = it }, label = "Type FLUSH to confirm", placeholder = "FLUSH", error = error, mono = true)
            }
        },
    )
}
