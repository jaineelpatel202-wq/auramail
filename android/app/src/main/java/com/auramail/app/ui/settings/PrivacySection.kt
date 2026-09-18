package com.auramail.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.Fingerprint
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.Screenshot
import androidx.compose.material.icons.outlined.Timer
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.auramail.app.data.DeviceSession
import com.auramail.app.data.revokeOtherSessions
import com.auramail.app.data.revokeSession
import com.auramail.app.data.sessions
import com.auramail.app.ui.MainViewModel
import com.auramail.app.ui.SettingsId
import com.auramail.app.ui.common.fullDate
import com.auramail.app.ui.common.timeAgo
import com.auramail.app.ui.design.AuraBadge
import com.auramail.app.ui.design.AuraButton
import com.auramail.app.ui.design.ButtonKind
import com.auramail.app.ui.design.ConfirmDialog
import com.auramail.app.ui.design.GlassGroup
import com.auramail.app.ui.design.Hairline
import com.auramail.app.ui.design.LoadedContent
import com.auramail.app.ui.design.SelectField
import com.auramail.app.ui.design.SettingRow
import com.auramail.app.ui.design.ToggleRow
import com.auramail.app.ui.design.Tone
import com.auramail.app.ui.design.rememberLoaded
import com.auramail.app.ui.login.LocalAppLock
import com.auramail.app.ui.theme.Aura

private val LOCK_AFTER = listOf(0 to "Immediately", 1 to "After 1 minute", 5 to "After 5 minutes", 15 to "After 15 minutes", 60 to "After 1 hour")

@Composable
fun PrivacySection(vm: MainViewModel) {
    val c = Aura.colors
    val auth = LocalAppLock.current
    val sessions = rememberLoaded { vm.api.sessions() }
    var revoke by remember { mutableStateOf<DeviceSession?>(null) }
    var revokeAll by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val canLock = auth?.available() == true

    SettingsPage(vm, SettingsId.Privacy) {
        GlassGroup("This phone", description = "Stored only on this device.") {
            ToggleRow(
                "Allow screenshots", vm.allowScreenshots, { vm.updateAllowScreenshots(it) },
                subtitle = if (vm.allowScreenshots) "Screenshots and the recent-apps preview can show your mail." else "Off — your mail stays out of screenshots, screen recordings and the recent-apps preview.",
                icon = Icons.Outlined.Screenshot,
            )
            Hairline()
            ToggleRow(
                "App lock", vm.appLock,
                { on ->
                    if (!on) vm.updateAppLock(false)
                    else auth?.authenticate("Turn on app lock") { ok, _ -> if (ok) vm.updateAppLock(true) }
                },
                subtitle = when {
                    !canLock && !vm.appLock -> "Set up a screen lock (PIN, pattern, fingerprint or face) on this phone to use app lock."
                    vm.appLock -> "Unlock with your fingerprint, face or screen lock when you return to AuraMail."
                    else -> "Require your fingerprint, face or screen lock to open AuraMail."
                },
                icon = Icons.Outlined.Fingerprint,
                enabled = canLock || vm.appLock,
            )
            if (vm.appLock) {
                Hairline()
                SettingRow("Lock again", subtitle = "After AuraMail has been in the background for this long.", icon = Icons.Outlined.Timer, stacked = true) {
                    SelectField(LOCK_AFTER, vm.lockAfterMinutes, { vm.updateLockAfter(it) })
                }
            }
        }

        GlassGroup("Signed-in devices", description = "Phones and browsers currently signed in to your AuraMail account.") {
            LoadedContent(sessions, "your devices") { list ->
                list.forEachIndexed { i, s ->
                    if (i > 0) Hairline(start = 60.dp)
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 10.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        val icon = when {
                            s.label.contains("Android", true) || s.label.contains("iPhone", true) -> Icons.Outlined.PhoneAndroid
                            s.label.contains("Mac", true) || s.label.contains("Windows", true) || s.label.contains("Linux", true) -> Icons.Outlined.Computer
                            else -> Icons.Outlined.Language
                        }
                        Box(Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(c.accentSoft), contentAlignment = Alignment.Center) {
                            Icon(icon, null, Modifier.size(19.dp), tint = c.accentText)
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(s.label, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (s.current) {
                                    Spacer(Modifier.width(6.dp))
                                    AuraBadge("This device", Tone.Success)
                                }
                            }
                            Text(
                                "Active ${timeAgo(s.lastSeenAt)} · signed in ${if (s.createdAt > 0) fullDate(s.createdAt) else "—"}",
                                style = MaterialTheme.typography.bodySmall, color = c.text2,
                            )
                        }
                        if (!s.current) AuraButton("Sign out", { revoke = s }, kind = ButtonKind.DangerGhost, small = true)
                    }
                }
                if (list.count { !it.current } > 0) {
                    Hairline(start = 0.dp)
                    Box(Modifier.padding(12.dp)) {
                        AuraButton("Sign out all other devices", { revokeAll = true }, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary, icon = Icons.AutoMirrored.Outlined.Logout)
                    }
                }
            }
        }
    }

    revoke?.let { s ->
        ConfirmDialog(
            "Sign out “${s.label}”?", "That device will need to sign in again to see your mail.", "Sign out", danger = true, busy = busy,
            onDismiss = { revoke = null },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t sign out that device") {
                    try {
                        vm.api.revokeSession(s.id)
                        sessions.data = sessions.data?.filterNot { it.id == s.id }
                        revoke = null
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
    if (revokeAll) {
        ConfirmDialog(
            "Sign out all other devices?", "Every other phone and browser will need to sign in again. This device stays signed in.", "Sign out others", danger = true, busy = busy,
            onDismiss = { revokeAll = false },
            onConfirm = {
                busy = true
                vm.launch("Couldn’t sign out other devices") {
                    try {
                        val r = vm.api.revokeOtherSessions()
                        vm.toast("Signed out ${r.revoked} other device${if (r.revoked == 1) "" else "s"}")
                        sessions.reload()
                        revokeAll = false
                    } finally {
                        busy = false
                    }
                }
            },
        )
    }
}
