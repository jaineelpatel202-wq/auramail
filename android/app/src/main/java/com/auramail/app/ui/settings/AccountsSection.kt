package com.auramail.app.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.Account
import com.auramail.app.data.patchAccount
import com.auramail.app.data.statuses
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.Route
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.AuraSwitch
import com.auramail.app.ui.design.Callout
import com.auramail.app.ui.design.EmptyState
import com.auramail.app.ui.design.GlassCard
import com.auramail.app.ui.design.GlassIconButton
import com.auramail.app.ui.design.PlainIconButton
import com.auramail.app.ui.design.pressable
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.theme.Aura
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Composable
fun AccountsSection(vm: MainViewModel) {
    val c = Aura.colors
    // Accounts and their live status are re-read from the server every time this screen opens.
    val fresh = rememberLoaded { vm.api.accounts().also { vm.setAccountsLocal(it) } }
    val statuses = rememberLoaded { vm.api.statuses() }
    val list = vm.accounts
    val signIn = rememberMailboxSignIn(vm)

    fun toggleSync(a: Account, v: Boolean) {
        vm.setAccountsLocal(list.map { if (it.id == a.id) it.copy(syncEnabled = v) else it })
        vm.launch("Couldn’t update sync") {
            try {
                vm.api.patchAccount(a.id, buildJsonObject { put("syncEnabled", v) })
                statuses.reload()
            } catch (e: Exception) {
                vm.reloadAccounts(); throw e
            }
        }
    }

    fun move(a: Account, dir: Int) {
        val order = list.toMutableList()
        val i = order.indexOfFirst { it.id == a.id }
        val j = i + dir
        if (i < 0 || j !in order.indices) return
        order[i] = order[j].also { order[j] = order[i] }
        val renumbered = order.mapIndexed { idx, acc -> acc.copy(sortOrder = idx) }
        vm.setAccountsLocal(renumbered)
        vm.launch("Couldn’t reorder accounts") {
            renumbered.filter { r -> list.firstOrNull { it.id == r.id }?.sortOrder != r.sortOrder }.forEach { r ->
                vm.api.patchAccount(r.id, buildJsonObject { put("sortOrder", r.sortOrder) })
            }
        }
    }

    SettingsPage(vm, SettingsId.Accounts, actions = {
        if (list.isNotEmpty()) GlassIconButton(Icons.Outlined.Add, "Add account", { vm.navigate(Route.AccountWizard) })
    }) {
        if (list.isEmpty() && fresh.loading) {
            com.auramail.app.ui.design.LoadingState()
        } else if (list.isEmpty()) {
            GlassCard {
                EmptyState(
                    Icons.Outlined.MarkEmailRead, "Link your first email account",
                    message = "Gmail, Outlook, iCloud, Yahoo or any IMAP/SMTP mailbox. Everything syncs into one unified inbox.",
                    actionLabel = "Add account", actionIcon = Icons.Outlined.Add, onAction = { vm.navigate(Route.AccountWizard) },
                )
            }
        } else {
            list.forEachIndexed { i, a ->
                val st = statuses.data?.firstOrNull { it.accountId == a.id }
                GlassCard {
                    Row(
                        Modifier.fillMaxWidth().pressable(label = a.title, scaleDown = false) { vm.navigate(Route.AccountDetail(a.id)) }.padding(start = 14.dp, top = 14.dp, end = 10.dp, bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        AccountAvatar(a.title, a.color)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(a.title, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                AuraBadge(PROVIDER_NAMES[a.provider] ?: a.provider.ifBlank { "IMAP" })
                                if (a.needsReconnect) NeedsReconnectBadge()
                            }
                            Text("${a.email} · ${lastSyncText(st?.sync?.lastSyncAt ?: a.lastSyncAt)}", style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            // An OAuth mailbox has no password: say how it is signed in so the missing password fields make sense.
                            a.oauthLabel?.let { Text("Signed in with $it", style = MaterialTheme.typography.bodySmall, color = c.text2, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                        }
                        AuraSwitch(a.syncEnabled, { toggleSync(a, it) })
                    }
                    Row(Modifier.fillMaxWidth().padding(start = 70.dp, end = 6.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        AccountStatusPill(st, a.syncEnabled)
                        Spacer(Modifier.weight(1f))
                        PlainIconButton(Icons.Outlined.KeyboardArrowUp, "Move up", { move(a, -1) }, size = 34.dp, enabled = i > 0)
                        PlainIconButton(Icons.Outlined.KeyboardArrowDown, "Move down", { move(a, 1) }, size = 34.dp, enabled = i < list.lastIndex)
                    }
                    // An expired or revoked Google/Microsoft grant stops sync and sending: make fixing it one tap away.
                    if (a.needsReconnect && a.oauthProvider != null) {
                        Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 14.dp)) {
                            ReconnectButton(signIn, a, Modifier.fillMaxWidth(), small = true)
                        }
                    }
                }
            }
            Text("Tap an account to edit it, check its servers or manage its folders. The switch pauses syncing; the arrows set the order used everywhere.", Modifier.padding(horizontal = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.text2)
            AuraButton("Add account", { vm.navigate(Route.AccountWizard) }, Modifier.fillMaxWidth(), icon = Icons.Outlined.Add)
        }
        Callout("Your passwords stay on this server", "Account passwords are encrypted with AES-256-GCM and are never sent back to the app. Where your provider supports it, use an app password instead of your main password.", icon = Icons.Outlined.Lock)
    }
}
